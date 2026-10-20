"""Native pointer probe for an isolated Electron test window, never a daily app."""
import ctypes
import json
import sys
import time


class Point(ctypes.Structure):
    _fields_ = [('x', ctypes.c_long), ('y', ctypes.c_long)]


user32 = ctypes.WinDLL('user32', use_last_error=True)
user32.SetProcessDpiAwarenessContext.argtypes = [ctypes.c_void_p]
user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
user32.WindowFromPoint.argtypes = [Point]
user32.WindowFromPoint.restype = ctypes.c_void_p
user32.GetAncestor.argtypes = [ctypes.c_void_p, ctypes.c_uint]
user32.GetAncestor.restype = ctypes.c_void_p
user32.mouse_event.argtypes = [ctypes.c_uint, ctypes.c_uint, ctypes.c_uint, ctypes.c_uint, ctypes.c_size_t]
request = json.loads(sys.argv[1])
original = Point()
user32.GetCursorPos(ctypes.byref(original))
target = request['target']
end = request.get('end', target)
pressed = False
try:
    hover = request['hover']
    user32.SetCursorPos(hover['x'], hover['y'])
    time.sleep(0.25)
    user32.SetCursorPos(target['x'], target['y'])
    time.sleep(0.2)
    hit = user32.WindowFromPoint(Point(target['x'], target['y']))
    if user32.GetAncestor(hit, 2) != int(request['hwnd']):
        raise RuntimeError('Native pointer does not hit the isolated test window; no click sent')
    user32.mouse_event(2, 0, 0, 0, 0)
    pressed = True
    if request.get('mode') == 'drag':
        time.sleep(min(0.5, max(0.1, request.get('hold', 0.1))))
        steps = min(20, max(1, request.get('steps', 1)))
        for step in range(1, steps + 1):
            user32.SetCursorPos(round(target['x'] + (end['x'] - target['x']) * step / steps),
                                round(target['y'] + (end['y'] - target['y']) * step / steps))
            if steps > 1:
                time.sleep(0.04)
        time.sleep(0.15)
    else:
        time.sleep(0.05)
    user32.mouse_event(4, 0, 0, 0, 0)
    pressed = False
    time.sleep(0.1)
    print(json.dumps({'native': True, 'mode': request.get('mode', 'click')}))
finally:
    if pressed:
        user32.mouse_event(4, 0, 0, 0, 0)
    current = Point()
    user32.GetCursorPos(ctypes.byref(current))
    # Respect any user pointer movement during the probe.
    if (current.x, current.y) in [(target['x'], target['y']), (end['x'], end['y'])]:
        user32.SetCursorPos(original.x, original.y)
