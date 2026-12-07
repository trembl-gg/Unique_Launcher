use napi::{Error, Result};
use napi_derive::napi;
use sha1::Sha1;
use sha2::{Digest, Sha256, Sha512};
use std::{
    fs::{self, File},
    io::{self, Read, Write},
    path::Path,
};

fn digest<D: Digest + Default>(path: &Path) -> Result<String> {
    let mut hash = D::default();
    let mut file = File::open(path)?;
    let mut buf = vec![0; 128 * 1024];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hash.update(&buf[..n]);
    }
    Ok(hash.finalize().iter().map(|b| format!("{b:02x}")).collect())
}
#[napi]
pub fn hash_file(path: String, algorithm: String) -> Result<String> {
    let p = Path::new(&path);
    match algorithm.as_str() {
        "sha256" => digest::<Sha256>(p),
        "sha512" => digest::<Sha512>(p),
        "sha1" => digest::<Sha1>(p),
        _ => Err(Error::from_reason("Unsupported hash algorithm")),
    }
}
pub(crate) fn linked(m: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        m.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        m.is_symlink()
    }
}
fn copy_tree(source: &Path, target: &Path) -> Result<()> {
    let stat = fs::symlink_metadata(source)?;
    if linked(&stat) {
        return Err(Error::from_reason(
            "Linked game files cannot be migrated automatically.",
        ));
    }
    if stat.is_dir() {
        match fs::create_dir(target) {
            Ok(()) => {}
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {
                let dest = fs::symlink_metadata(target)?;
                if linked(&dest) || !dest.is_dir() {
                    return Err(Error::from_reason("Invalid destination directory"));
                }
            }
            Err(e) => return Err(e.into()),
        }
        for entry in fs::read_dir(source)? {
            let entry = entry?;
            copy_tree(&entry.path(), &target.join(entry.file_name()))?;
        }
    } else if stat.is_file() {
        let mut input = File::open(source)?;
        let mut out = File::create_new(target)?;
        io::copy(&mut input, &mut out)?;
        out.flush()?;
        drop(out);
        if digest::<Sha256>(source)? != digest::<Sha256>(target)? {
            return Err(Error::from_reason(
                "Game file verification failed. The original folder is unchanged.",
            ));
        }
    } else {
        return Err(Error::from_reason("Unsupported file in the game folder."));
    }
    Ok(())
}
#[napi]
pub fn copy_verified(source: String, target: String) -> Result<()> {
    copy_tree(Path::new(&source), Path::new(&target))
}
