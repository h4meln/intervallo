"""Rebuild the 60-second leader and the MP4 headers for its shorter cuts."""
from pathlib import Path
import os
import shutil
import struct
import subprocess
import tempfile
import zipfile

root = Path(__file__).resolve().parents[1]


def encode(*args):
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *args], check=True)


def split_video(path):
    data = path.read_bytes()
    offset = 0
    while offset + 8 <= len(data):
        size, kind = struct.unpack_from(">I4s", data, offset)
        if size < 8:
            break
        if kind == b"mdat" and offset + size == len(data):
            return data[:offset+8], data[offset+8:]
        offset += size
    raise ValueError("Expected fast-start MP4 with a final media-data box")


with tempfile.TemporaryDirectory() as work:
    os.chdir(work)
    shutil.copy(Path(os.environ["WINDIR"], "Fonts", "arialbd.ttf"), "type.ttf")
    # Draw one mechanical revolution, then number successive turns.
    radius = "hypot(X-W/2,Y-H/2)"
    angle = "mod(atan2(Y-H/2,X-W/2)+2.5*PI,2*PI)"
    ring = f"min(abs({radius}-166),abs({radius}-184))"
    gray = f"if(lt({ring},1.6)+lt(abs(X-W/2),1)+lt(abs(Y-H/2),1),60,if(lt({angle},2*PI*T),143,198))"
    encode("-f","lavfi","-i","color=c=gray:size=854x480:rate=24","-t","1","-vf",
           f"geq=lum='{gray}':cb=121:cr=133,noise=alls=3:allf=t",
           "-c:v","ffv1","dial.mkv")
    master = Path("leader.mp4")
    encode("-stream_loop","-1","-i","dial.mkv","-t","60","-vf",
           r"drawtext=fontfile=type.ttf:text='%{eif\:60-floor(n/24)\:d}':fontcolor=0x20201e:fontsize=184:x=(w-tw)/2:y=(h-th)/2",
           "-c:v","libx264","-preset","fast","-crf","23","-g","24","-bf","0","-sc_threshold","0",
           "-pix_fmt","yuv420p","-movflags","+faststart",master)
    _, payload = split_video(master)
    headers = Path("headers.zip")
    with zipfile.ZipFile(headers, "w", zipfile.ZIP_DEFLATED) as archive:
        for seconds in range(1, 60):
            encode("-ss",str(60-seconds),"-i",master,"-map","0:v","-c","copy","-movflags","+faststart","cut.mp4")
            prefix, samples = split_video(Path("cut.mp4"))
            if not payload.endswith(samples):
                raise ValueError(f"Unexpected sample layout at {seconds}s")
            archive.writestr(str(seconds),struct.pack(">I",len(samples))+prefix)
    shutil.copy(master,root/"media"/"leader.mp4")
    shutil.copy(headers,root/"media"/"leader-headers.zip")
    os.chdir(root)
