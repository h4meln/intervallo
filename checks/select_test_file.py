"""Fill the Windows file chooser opened by the isolated integration-test server."""
import ctypes as C
from ctypes import wintypes as W
from pathlib import Path
import sys
import time

server_pid = int(sys.argv[1])
cancel_folder = sys.argv[2] == "--cancel-folder"
file = None if cancel_folder else Path(sys.argv[2]).resolve(strict=True)
title = "Scegli una cartella della sala" if cancel_folder else "Collega il file originale a Intervallo"
user = C.WinDLL("user32", use_last_error=True)
user.FindWindowExW.argtypes = [W.HWND, W.HWND, W.LPCWSTR, W.LPCWSTR]
user.FindWindowExW.restype = W.HWND
user.GetWindowThreadProcessId.argtypes = [W.HWND, C.POINTER(W.DWORD)]
user.GetDlgItem.argtypes = [W.HWND, C.c_int]
user.GetDlgItem.restype = W.HWND
user.SendMessageW.argtypes = [W.HWND, W.UINT, W.WPARAM, W.LPCWSTR]
user.GetForegroundWindow.restype = W.HWND
user.GetWindowLongW.argtypes = [W.HWND,C.c_int]
user.PostMessageW.argtypes = [W.HWND, W.UINT, W.WPARAM, W.LPARAM]
deadline = time.monotonic() + (55 if cancel_folder else 16)
while time.monotonic() < deadline:
    dialog = None
    while True:
        dialog = user.FindWindowExW(None,dialog,"#32770",title)
        if not dialog:
            break
        pid = W.DWORD()
        user.GetWindowThreadProcessId(dialog, C.byref(pid))
        if pid.value != server_pid:
            continue
        if not user.IsWindowVisible(dialog): continue
        time.sleep(.15)
        assert user.GetForegroundWindow()==dialog or user.GetWindowLongW(dialog,-20)&8, "Selettore rimasto dietro alle altre finestre"
        if cancel_folder:
            assert user.PostMessageW(dialog,0x10,0,0)
            sys.exit(0)
        children = []
        @C.WINFUNCTYPE(W.BOOL,W.HWND,W.LPARAM)
        def collect(hwnd,_):
            name = C.create_unicode_buffer(80)
            user.GetClassNameW(hwnd,name,80)
            children.append((hwnd,name.value,user.GetDlgCtrlID(hwnd)))
            return True
        user.EnumChildWindows(dialog,collect,0)
        edit = next((h for h,c,i in children if c == "Edit" and i == 1148), None)
        if not edit:
            edit = next((h for h,c,i in children if c == "Edit"), None)
        if edit and user.IsWindowVisible(dialog):
            time.sleep(.65)
            user.SendMessageW(dialog,0x468,1148,str(file))
            assert user.SendMessageW(edit,0x000c,0,str(file)), "Nome file non accettato"
            ok = user.GetDlgItem(dialog,1)
            assert ok and user.PostMessageW(dialog,0x0111,1,ok), "Impossibile confermare la scelta"
            time.sleep(.8)
            if not user.IsWindow(dialog):
                sys.exit(0)
            user.PostMessageW(edit,0x0100,13,1)
            user.PostMessageW(edit,0x0101,13,1)
            time.sleep(.4)
            if not user.IsWindow(dialog): sys.exit(0)
    time.sleep(.15)
@C.WINFUNCTYPE(W.BOOL,W.HWND,W.LPARAM)
def debug_dialog(hwnd, _):
    pid = W.DWORD()
    user.GetWindowThreadProcessId(hwnd, C.byref(pid))
    if pid.value == server_pid:
        title=C.create_unicode_buffer(256)
        user.GetWindowTextW(hwnd,title,256)
        print("Test window",repr(title.value),user.IsWindowVisible(hwnd),file=sys.stderr)
    return True
user.EnumWindows(debug_dialog,0)
raise RuntimeError("Selettore del profilo di test non trovato")
