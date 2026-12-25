from pathlib import Path
import hashlib
b=bytearray(Path("http.bundle").read_bytes())
i=0x2db4bf
x=b[i:i+693]
o=Path("bundle").read_bytes()[i:i+693]
# Both listeners use the current player clock. Use the event if the player was released.
assert x[0x2e:0x34]==o[0x2e:0x34]
patch=o[0x12:0x16]+bytes([o[0x27],10,2])+bytes([o[0x50],2,9])+o[12:14]*2+o[0x21:0x27]
assert len(patch)==20
b[i+0x20:i+0x34]=patch
b[-20:]=hashlib.sha1(b[:-20]).digest()
Path('clock.bundle').write_bytes(b)
