use windows::{
    core::{factory, Interface, Result},
    Graphics::{
        Capture::{Direct3D11CaptureFramePool, GraphicsCaptureItem, GraphicsCaptureSession},
        DirectX::{Direct3D11::IDirect3DDevice, DirectXPixelFormat},
        SizeInt32,
    },
    Win32::{
        Foundation::{E_FAIL, E_NOTIMPL, E_POINTER, HWND},
        Graphics::{Direct3D::D3D_DRIVER_TYPE_HARDWARE, Direct3D11::*, Dxgi::IDXGIDevice},
        System::WinRT::{
            Direct3D11::{CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess},
            Graphics::Capture::IGraphicsCaptureItemInterop,
            RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED,
        },
    },
};

const FORMAT: DirectXPixelFormat = DirectXPixelFormat::B8G8R8A8UIntNormalized;

// Keep WinRT and the D3D immediate context on the capture worker.
pub(super) struct Apartment;

impl Apartment {
    pub fn initialize() -> Result<Self> {
        unsafe { RoInitialize(RO_INIT_MULTITHREADED)? };
        Ok(Self)
    }
}

impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { RoUninitialize() };
    }
}

#[derive(Debug, PartialEq)]
pub(super) struct Frame {
    pub width: i32,
    pub height: i32,
    pub pixels: Vec<u8>,
}

pub(super) struct Capture {
    session: GraphicsCaptureSession,
    pool: Direct3D11CaptureFramePool,
    device: ID3D11Device,
    context: ID3D11DeviceContext,
    winrt: IDirect3DDevice,
    size: SizeInt32,
    staging: Option<ID3D11Texture2D>,
}

impl Capture {
    pub fn start(window: HWND) -> Result<Self> {
        if !GraphicsCaptureSession::IsSupported()? {
            return Err(E_NOTIMPL.into());
        }
        let item: GraphicsCaptureItem = unsafe {
            factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()?
                .CreateForWindow(window)?
        };
        let size = item.Size()?;
        let mut device = None;
        let mut context = None;
        unsafe {
            D3D11CreateDevice(
                None,
                D3D_DRIVER_TYPE_HARDWARE,
                Default::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                None,
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut context),
            )?;
        }
        let device = device.ok_or(E_POINTER)?;
        let context = context.ok_or(E_POINTER)?;
        let winrt: IDirect3DDevice = unsafe {
            CreateDirect3D11DeviceFromDXGIDevice(&device.cast::<IDXGIDevice>()?)?.cast()?
        };
        let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(&winrt, FORMAT, 2, size)?;
        let session = pool.CreateCaptureSession(&item)?;
        let _ = session.SetIsCursorCaptureEnabled(false);
        // On newer Windows builds, avoid producing unused frames at monitor refresh rate.
        let _ = session.SetMinUpdateInterval(windows::Foundation::TimeSpan {
            Duration: super::FRAME_INTERVAL.as_nanos() as i64 / 100,
        });
        session.StartCapture()?;
        Ok(Self {
            session,
            pool,
            device,
            context,
            winrt,
            size,
            staging: None,
        })
    }

    pub fn read(&mut self, spare: &mut Vec<u8>) -> Result<Option<Frame>> {
        let frame = match self.pool.TryGetNextFrame() {
            Ok(frame) => frame,
            // A successful WinRT call with a null interface means the pool is empty.
            Err(error) if error.code().is_ok() => return Ok(None),
            Err(error) => return Err(error),
        };
        let size = frame.ContentSize()?;
        if size.Width <= 0 || size.Height <= 0 || size.Width > 2048 || size.Height > 2048 {
            frame.Close()?;
            return Ok(None);
        }
        if size != self.size {
            frame.Close()?;
            self.pool.Recreate(&self.winrt, FORMAT, 2, size)?;
            self.size = size;
            self.staging = None;
            return Ok(None);
        }

        let row_bytes = size.Width as usize * 4;
        let mut pixels = std::mem::take(spare);
        pixels.clear();
        pixels.reserve(row_bytes * size.Height as usize);
        unsafe {
            let source: ID3D11Texture2D = frame
                .Surface()?
                .cast::<IDirect3DDxgiInterfaceAccess>()?
                .GetInterface()?;
            let mut desc = D3D11_TEXTURE2D_DESC::default();
            source.GetDesc(&mut desc);
            if desc.Width != size.Width as u32 || desc.Height != size.Height as u32 {
                return Err(E_FAIL.into());
            }
            if self.staging.is_none() {
                desc.Usage = D3D11_USAGE_STAGING;
                desc.BindFlags = 0;
                desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
                desc.MiscFlags = 0;
                self.device
                    .CreateTexture2D(&desc, None, Some(&mut self.staging))?;
            }
            let staging = self.staging.as_ref().ok_or(E_POINTER)?;
            self.context.CopyResource(staging, &source);
            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            self.context
                .Map(staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))?;
            if mapped.pData.is_null() || (mapped.RowPitch as usize) < row_bytes {
                self.context.Unmap(staging, 0);
                return Err(E_FAIL.into());
            }
            // Only the visible BGRA bytes of each row belong to the image. Never send
            // GPU alignment padding to WebView2 or retain a pointer past Unmap.
            for row in 0..size.Height as usize {
                let src = mapped
                    .pData
                    .cast::<u8>()
                    .add(row * mapped.RowPitch as usize);
                pixels.extend_from_slice(std::slice::from_raw_parts(src, row_bytes));
            }
            self.context.Unmap(staging, 0);
        }
        frame.Close()?;
        Ok(Some(Frame {
            width: size.Width,
            height: size.Height,
            pixels,
        }))
    }
}

impl Drop for Capture {
    fn drop(&mut self) {
        let _ = self.session.Close();
        let _ = self.pool.Close();
        let _ = self.winrt.Close();
        self.staging = None;
        unsafe {
            self.context.ClearState();
            self.context.Flush();
        }
    }
}
