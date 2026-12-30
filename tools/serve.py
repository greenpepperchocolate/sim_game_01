"""ゲームをローカルで配信する（キャッシュさせないので、Excel や CSS を直したら再読み込みだけで反映される）"""
import http.server
import os
import re
import sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_head(self):
        self.range_remaining = None
        requested = re.fullmatch(r"bytes=([0-9]{0,19})-([0-9]{0,19})", self.headers.get("Range", ""))
        if self.command != "GET" or not requested or not any(requested.groups()):
            return super().send_head()

        path = self.translate_path(self.path)
        if not os.path.isfile(path):
            return super().send_head()
        try:
            source = open(path, "rb")
        except OSError:
            return super().send_head()

        try:
            info = os.fstat(source.fileno())
            size = info.st_size
            modified = self.date_time_string(info.st_mtime)
            if self.headers.get("If-Range", modified) != modified:
                source.close()
                return super().send_head()

            lower, upper = requested.groups()
            if lower:
                first = int(lower)
                last = min(int(upper), size - 1) if upper else size - 1
            else:
                first = max(0, size - int(upper))
                last = size - 1
            if first > last:
                source.close()
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return None

            source.seek(first)
            self.range_remaining = last - first + 1
            self.send_response(206)
            self.send_header("Content-Type", self.guess_type(path))
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Range", f"bytes {first}-{last}/{size}")
            self.send_header("Content-Length", str(self.range_remaining))
            self.send_header("Last-Modified", modified)
            self.end_headers()
            return source
        except Exception:
            source.close()
            raise

    def copyfile(self, source, outputfile):
        if self.range_remaining is None:
            return super().copyfile(source, outputfile)
        while self.range_remaining:
            chunk = source.read(min(self.range_remaining, 128 * 1024))
            if not chunk:
                break
            outputfile.write(chunk)
            self.range_remaining -= len(chunk)


http.server.ThreadingHTTPServer(("127.0.0.1", PORT), NoCacheHandler).serve_forever()
