"""out/subs.json → subtitles_en.srt (subtitles are burned into the picture, so the .srt is not named like the video)"""
import os, subprocess, sys
H = os.path.dirname(os.path.abspath(__file__)); LIB = os.environ['LIB']
subprocess.run(['node', os.path.join(H, 'subs.mjs')], check=True, cwd=LIB, env={**os.environ, 'LIB': LIB})
subprocess.run([sys.executable, os.path.join(LIB, 'core/render/srt.py'), os.path.join(H, 'out/subs.json'), os.path.join(H, 'subtitles_en.srt')], check=True)
