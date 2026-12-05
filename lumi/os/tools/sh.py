# Run one command in the emulator's serial root shell (DEBUG=1): python3 sh.py "<command>" [seconds to wait]
import socket, sys, time, re
s = socket.socket(socket.AF_UNIX); s.connect(sys.argv[3] if len(sys.argv) > 3 else 'out/emu/serial.sock'); s.settimeout(0.5)
def drain():
    out = b''
    try:
        while True:
            d = s.recv(65536)
            if not d: break
            out += d
    except socket.timeout: pass
    return out
drain(); s.send(b'\n'); time.sleep(.5); drain()
s.send(b"echo __S; " + sys.argv[1].encode() + b" 2>&1; echo __E\n")
end = time.time() + float(sys.argv[2] if len(sys.argv) > 2 else 15); out = b''
while time.time() < end and b'\n__E' not in out: out += drain()
t = out.decode(errors='replace'); t = re.sub(r'\x1b\[[0-9;?]*[a-zA-Z]', '', t)
print(t.split('__S', 2)[-1].split('__E')[0].strip())
