import http.server
import socketserver
import webbrowser
import threading
import os

# Define the directory to serve (current directory)
serve_directory = os.path.abspath(os.path.dirname(__file__))

# Change working directory to serve_directory
os.chdir(serve_directory)

# Server configuration
PORT = 8000

class SPAServer(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        # Translate the path to physical path
        path = self.translate_path(self.path)
        # If the file/dir doesn't exist, serve index.html
        if not os.path.exists(path):
            self.path = '/index.html'
        return super().do_GET()

    def end_headers(self):
        # Send cache-control headers to prevent browser caching of files
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')
        super().end_headers()

# Function to open the browser after server starts
def open_browser():
    webbrowser.open_new(f'http://localhost:{PORT}')

# Start the server in a separate thread so we can open the browser
if __name__ == "__main__":
    # Start thread to open browser after a short delay
    threading.Timer(1.0, open_browser).start()
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.TCPServer(("", PORT), SPAServer) as httpd:
        print(f"Serving at http://localhost:{PORT}")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nShutting down server.")
            httpd.server_close()
