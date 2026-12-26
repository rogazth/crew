# The names of the windows that are on the display, one a line: what an X window manager would show the person.
import ctypes, sys
X=ctypes.CDLL("libX11.so.6"); X.XOpenDisplay.restype=ctypes.c_void_p; X.XDefaultRootWindow.argtypes=[ctypes.c_void_p]; X.XDefaultRootWindow.restype=ctypes.c_ulong
d=X.XOpenDisplay(None); root=X.XDefaultRootWindow(d)
def kids(w):
    r=ctypes.c_ulong();p=ctypes.c_ulong();c=ctypes.POINTER(ctypes.c_ulong)();n=ctypes.c_uint()
    X.XQueryTree(ctypes.c_void_p(d),ctypes.c_ulong(w),ctypes.byref(r),ctypes.byref(p),ctypes.byref(c),ctypes.byref(n)); return [c[i] for i in range(n.value)]
def name(w):
    s=ctypes.c_char_p(); X.XFetchName(ctypes.c_void_p(d),ctypes.c_ulong(w),ctypes.byref(s)); return (s.value or b"").decode("latin1")
class A(ctypes.Structure): _fields_=[("x",ctypes.c_int),("y",ctypes.c_int),("w",ctypes.c_int),("h",ctypes.c_int),("rest",ctypes.c_char*200)]
for w in kids(root):
    a=A(); X.XGetWindowAttributes(ctypes.c_void_p(d),ctypes.c_ulong(w),ctypes.byref(a))
    n=name(w)
    ms=ctypes.cast(ctypes.byref(a),ctypes.POINTER(ctypes.c_int))
    if n and a.w>50: print(f"{n} {a.w}x{a.h}")
