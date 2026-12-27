"""Embed the Studio icon, visual styles manifest and Windows file properties."""
import ctypes
from ctypes import wintypes
import struct
import sys
from pathlib import Path

def icon_group(path, first_id):
    raw = path.read_bytes()
    reserved, kind, count = struct.unpack_from("<HHH", raw)
    if (reserved, kind) != (0, 1) or not count:
        raise ValueError(f"Icona non valida: {path}")
    group = bytearray(raw[:6])
    for index in range(count):
        entry = 6 + index * 16
        length, start = struct.unpack_from("<II", raw, entry + 8)
        image = raw[start:start + length]
        if len(image) != length or not image.startswith(b"\x89PNG\r\n\x1a\n"):
            raise ValueError(f"Formato inatteso: {path}")
        ident = first_id + index
        update(3, ident, image)
        group.extend(raw[entry:entry + 12] + struct.pack("<H", ident))
    return bytes(group), first_id + count


def utf16(text):
    return (text + "\0").encode("utf-16le")

def pad(data):
    return data + b"\0" * (-len(data) % 4)

def block(name, value=b"", kind=1, children=()):
    prefix = pad(struct.pack("<HHH", 0, len(value)//2 if kind==1 else len(value), kind) + utf16(name))
    data = prefix + value
    for child in children:
        data = pad(data) + child
    return struct.pack("<H", len(data)) + data[2:]

product_version = (Path(__file__).resolve().parents[1] / "VERSION").read_text(encoding="utf-8").strip()
major, minor, patch = (int(part) for part in product_version.split("."))
ms, ls = major << 16 | minor, patch << 16
metadata = {"FileDescription":"Intervallo · Regia di proiezione", "ProductName":"Intervallo",
            "FileVersion":product_version, "ProductVersion":product_version, "OriginalFilename":"Intervallo.exe"}
table = block("041004B0", children=[block(k, utf16(v)) for k,v in metadata.items()])
fixed = struct.pack("<13I", 0xFEEF04BD,0x10000,ms,ls,ms,ls,0x3f,0,0x40004,1,0,0,0)
version = block("VS_VERSION_INFO",fixed,0,[block("StringFileInfo",children=[table]),
                block("VarFileInfo",children=[block("Translation",struct.pack("<HH",0x410,1200),0)])])
manifest=f'''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
<assemblyIdentity name="Intervallo" version="{product_version}.0" processorArchitecture="amd64" type="win32"/>
<dependency><dependentAssembly><assemblyIdentity type="win32" name="Microsoft.Windows.Common-Controls" version="6.0.0.0" processorArchitecture="*" publicKeyToken="6595b64144ccf1df" language="*"/></dependentAssembly></dependency>
<trustInfo xmlns="urn:schemas-microsoft-com:asm.v3"><security><requestedPrivileges><requestedExecutionLevel level="asInvoker" uiAccess="false"/></requestedPrivileges></security></trustInfo></assembly>'''.encode('utf-8')
kernel=ctypes.WinDLL("kernel32",use_last_error=True)
kernel.BeginUpdateResourceW.argtypes=[wintypes.LPCWSTR,wintypes.BOOL]
kernel.BeginUpdateResourceW.restype=wintypes.HANDLE
kernel.UpdateResourceW.argtypes=[wintypes.HANDLE,ctypes.c_void_p,ctypes.c_void_p,wintypes.WORD,ctypes.c_void_p,wintypes.DWORD]
kernel.EndUpdateResourceW.argtypes=[wintypes.HANDLE,wintypes.BOOL]
handle=kernel.BeginUpdateResourceW(str(Path(sys.argv[1]).resolve()),False)
if not handle: raise ctypes.WinError(ctypes.get_last_error())
def update(kind,ident,data,language=0):
    if not kernel.UpdateResourceW(handle,kind,ident,language,data,len(data)):
        raise ctypes.WinError(ctypes.get_last_error())
try:
    root = Path(__file__).resolve().parents[1] / "assets" / "windows"
    next_id = 1
    for group_id, key in enumerate(("classica", "foulard", "fiocco", "cappello"), 1):
        group, next_id = icon_group(root / (key + ".ico"), next_id)
        update(14, group_id, group)
    update(16,1,version,0x410)
    update(24,1,manifest)
except BaseException:
    kernel.EndUpdateResourceW(handle,True)
    raise
if not kernel.EndUpdateResourceW(handle,False): raise ctypes.WinError(ctypes.get_last_error())

# UpdateResource can move Go's stripped .symtab when it inserts .rsrc.
# Keep the COFF file pointer on its four-byte string table for PE readers.
with Path(sys.argv[1]).open("r+b") as image:
    image.seek(60)
    pe = struct.unpack("<I", image.read(4))[0]
    image.seek(pe + 4)
    _, sections, _, table_offset, symbols, optional_size, _ = struct.unpack("<HHIIIHH", image.read(20))
    if table_offset and symbols == 0:
        image.seek(pe + 24 + optional_size)
        for _ in range(sections):
            header = image.read(40)
            if header[:8].rstrip(b"\0") == b".symtab":
                raw_offset = struct.unpack_from("<I", header, 20)[0]
                if raw_offset != table_offset:
                    image.seek(pe + 12)
                    image.write(struct.pack("<I", raw_offset))
                break

if len(sys.argv)>2:
    Path(sys.argv[1]).replace(Path(sys.argv[2]))
