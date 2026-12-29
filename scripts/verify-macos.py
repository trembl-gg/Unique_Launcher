from pathlib import Path
import re, subprocess, os
bundle = Path('UNIQUE Guest Preview.app/Contents')
root = bundle/'Resources/app'
binaries = [bundle/'MacOS/node', bundle/'MacOS/unique-launcher', root/'lib/launcher-core.node']
for binary in binaries:
    arch = subprocess.check_output(['lipo','-archs',binary],text=True).strip()
    print(binary.name,arch)
    assert arch == os.environ['EXPECTED_ARCH']
tracked = set(subprocess.check_output(['git','ls-files','lib','renderer','main.js','package.json','unique.png','webview2/electron-shim.js','webview2/node-backend.js'],text=True).splitlines())
seen = set()
count = 0
for p in bundle.rglob('*'):
    assert not p.is_symlink(), p
    if p.is_dir(): continue
    assert p.is_file()
    if p in binaries or p in [bundle/'Info.plist',bundle/'_CodeSignature/CodeResources']: continue
    rel = p.relative_to(root)
    assert not set(rel.parts).intersection({'.git','.ssh','.npmrc','.env','launcher-data.json','saves','logs','accounts.json','auth.json','credentials.json'}), rel
    assert p.suffix.lower() not in {'.log','.p12','.pem','.key','.pfx','.sqlite','.db','.jar','.exe','.dll','.node'},rel
    raw = p.read_bytes()
    if rel.parts[0]=='node_modules':
        assert raw==(Path.cwd()/rel).read_bytes()
    else:
        assert rel.as_posix() in tracked, rel
        assert raw == subprocess.check_output(['git','show','HEAD:'+rel.as_posix()])
        seen.add(rel.as_posix())
    assert not re.search(rb'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{60}|AKIA[A-Z0-9]{16}',raw),rel
    count+=1
assert seen==tracked
print('Verified package inventory:',len(seen),'tracked resources,',count-len(seen),'production dependency files')
