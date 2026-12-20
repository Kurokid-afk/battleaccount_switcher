"""Per-Windows-user storage only for logins explicitly remembered by this application."""
import ctypes as ct
from ctypes import wintypes as w
import json
import os
from pathlib import Path
import tempfile
import hashlib

class Blob(ct.Structure):
    _fields_ = [("size", w.DWORD), ("data", ct.c_void_p)]

def protect(buf, decode=False):
    api = ct.WinDLL("crypt32",use_last_error=True)
    kernel = ct.WinDLL("kernel32")
    kernel.LocalFree.argtypes = [ct.c_void_p]
    kernel.LocalFree.restype = ct.c_void_p
    fn = api.CryptUnprotectData if decode else api.CryptProtectData
    fn.argtypes = [ct.POINTER(Blob), ct.c_void_p, ct.POINTER(Blob),
                   ct.c_void_p, ct.c_void_p, w.DWORD, ct.POINTER(Blob)]
    fn.restype = w.BOOL
    raw = ct.create_string_buffer(buf)
    src = Blob(len(buf),ct.addressof(raw))
    out = Blob()
    try:
        # CRYPTPROTECT_UI_FORBIDDEN, user scope. Never use machine-wide encryption.
        if not fn(ct.byref(src),None,None,None,None,1,ct.byref(out)):
            raise ct.WinError(ct.get_last_error())
        return ct.string_at(out.data,out.size)
    finally:
        ct.memset(raw,0,len(buf))
        if out.data:
            ct.memset(out.data,0,out.size)
            kernel.LocalFree(out.data)

class Store:
    def __init__(self, root):
        self.root=Path(root)
        key=hashlib.sha256(str(Path.home()).casefold().encode()).hexdigest()[:20]
        self.path=self.root/("authorizations-"+key+".dpapi")
        self.revision=None
        self.broken=False

    def read(self):
        if not self.path.exists(): return []
        try:
            raw=self.path.read_bytes()
            self.revision=hashlib.sha256(raw).digest()
            if not 1<=len(raw)<=1024*1024: raise ValueError()
            state=json.loads(protect(raw,True))
            if state.get("format")!="OWReports-1" or not isinstance(state.get("accounts"),list):
                raise ValueError()
            return state["accounts"]
        except Exception:
            self.broken=True
            return []

    def write(self,accounts,reset=False):
        if not reset:
            if self.broken: raise ValueError("unreadable")
            existing=hashlib.sha256(self.path.read_bytes()).digest() if self.path.exists() else None
            if existing!=self.revision: raise ValueError("changed")
        if not accounts:
            self.path.unlink(missing_ok=True)
            self.broken=False
            self.revision=None
            return
        data=protect(json.dumps(dict(format="OWReports-1",accounts=accounts)).encode())
        self.root.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=self.root,delete=False) as f:
            tmp=Path(f.name)
            try:
                f.write(data)
                f.flush()
                os.fsync(f.fileno())
                f.close()
                os.replace(tmp,self.path)
                self.revision=hashlib.sha256(data).digest()
            finally:
                f.close()
                tmp.unlink(missing_ok=True)

