# RapidOCR locates lines and RapidLayout classifies page regions. The client
# matches these coordinates to the filing's text layer or CourtListener OCR.

import base64
import io
import json
import os
import sys
from http.server import BaseHTTPRequestHandler

# rapidocr_onnxruntime and rapid_layout are vendored (not pip-installed)
# specifically to avoid pulling in the full opencv-python build alongside
# opencv-python-headless -- see api/_vendor/README.md and requirements.txt.
_VENDOR_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), '_vendor')
if _VENDOR_DIR not in sys.path:
    sys.path.insert(0, _VENDOR_DIR)

MAX_BODY_BYTES = 15 * 1024 * 1024

# RECAP filing stamps and page-number footers sit close to the physical edge
# of the page; ordinary document content essentially never starts or ends
# within this margin on a standard US Letter page. Fallback only -- used
# when RapidLayout doesn't confidently cover a given line (e.g. the model
# found nothing at all on an unusual page).
HEADER_BAND_FRACTION = 0.09
FOOTER_BAND_FRACTION = 0.93

# RapidLayout's CDLA class names, mapped onto this endpoint's region
# vocabulary. header/footer keep the existing header-band/footer-band names
# so lib/recap-client.js's stripLayoutConfirmedEdgeLines (which checks for
# those two exact strings) keeps working unchanged. title/table are new --
# consumed by lib/pleading-structure.js for case-caption/heading detection.
# Everything else (text, figure, figure_caption, reference, equation)
# collapses to 'content', same as before this change.
LAYOUT_CLASS_TO_REGION = {
    'header': 'header-band',
    'footer': 'footer-band',
    'title': 'title',
    'table': 'table',
    'table_caption': 'table',
}

_engine = None
_layout_engine = None


def get_engine():
    global _engine
    if _engine is None:
        from rapidocr_onnxruntime import RapidOCR
        _engine = RapidOCR()
    return _engine


def get_layout_engine():
    global _layout_engine
    if _layout_engine is None:
        from rapid_layout import RapidLayout
        _layout_engine = RapidLayout()
    return _layout_engine


def classify_by_position(poly, page_height):
    if not poly or not page_height:
        return 'content'
    y_values = [point[1] for point in poly]
    y_center = (min(y_values) + max(y_values)) / 2
    relative_y = y_center / page_height
    if relative_y < HEADER_BAND_FRACTION:
        return 'header-band'
    if relative_y > FOOTER_BAND_FRACTION:
        return 'footer-band'
    return 'content'


def region_from_layout(poly, layout_boxes, layout_classes):
    """Region of the RapidLayout box a detected line mostly sits inside, or
    None if nothing covers most of the line (a genuinely unclassified line,
    not force-fit into whichever region happens to be nearest)."""
    if not poly or not layout_boxes:
        return None
    xs = [point[0] for point in poly]
    ys = [point[1] for point in poly]
    x1, y1, x2, y2 = min(xs), min(ys), max(xs), max(ys)
    line_area = max(x2 - x1, 1e-6) * max(y2 - y1, 1e-6)
    best_overlap, best_class = 0.0, None
    for box, class_name in zip(layout_boxes, layout_classes):
        bx1, by1, bx2, by2 = box
        ix1, iy1 = max(x1, bx1), max(y1, by1)
        ix2, iy2 = min(x2, bx2), min(y2, by2)
        if ix2 <= ix1 or iy2 <= iy1:
            continue
        overlap = ((ix2 - ix1) * (iy2 - iy1)) / line_area
        if overlap > best_overlap:
            best_overlap, best_class = overlap, class_name
    if best_overlap < 0.5:
        return None
    return best_class


def classify_line(poly, page_height, layout_boxes, layout_classes):
    layout_class = region_from_layout(poly, layout_boxes, layout_classes)
    if layout_class is not None:
        return LAYOUT_CLASS_TO_REGION.get(layout_class, 'content')
    return classify_by_position(poly, page_height)


class handler(BaseHTTPRequestHandler):
    def do_POST(self):
        try:
            length = int(self.headers.get('Content-Length') or 0)
        except ValueError:
            length = 0
        if length <= 0 or length > MAX_BODY_BYTES:
            self._send_json(400, {'error': 'Request body missing or too large (max 15MB).'})
            return

        try:
            raw_body = self.rfile.read(length)
            payload = json.loads(raw_body.decode('utf-8'))
            image_data_url = payload.get('image') if isinstance(payload, dict) else None
            if not image_data_url or not isinstance(image_data_url, str):
                self._send_json(400, {'error': 'Missing "image" (base64 data URL) in request body.'})
                return

            image_bytes = base64.b64decode(image_data_url.split(',', 1)[-1])

            from PIL import Image
            import numpy as np

            with Image.open(io.BytesIO(image_bytes)) as decoded:
                image = decoded.convert('RGB')
            width, height = image.size
            image_array = np.array(image)

            engine = get_engine()
            result, elapse = engine(image_array)

            # Layout region classification is a best-effort refinement on
            # top of RapidOCR's line detections, not a requirement for them
            # -- if it fails for any reason, every line just falls back to
            # classify_by_position below instead of the request failing.
            layout_boxes, layout_classes, layout_ms = [], [], None
            try:
                import time
                layout_start = time.monotonic()
                layout_result = get_layout_engine()(image_array)
                layout_ms = round((time.monotonic() - layout_start) * 1000, 1)
                layout_boxes = [list(box) for box in (layout_result.boxes or [])]
                layout_classes = list(layout_result.class_names or [])
            except Exception as layout_error:  # noqa: BLE001
                print(f'Layout region classification unavailable, using position fallback: {layout_error}', file=sys.stderr)

            lines = []
            for box, text, score in (result or []):
                lines.append({
                    'poly': [[float(x), float(y)] for x, y in box],
                    'text': text,
                    'score': float(score),
                    'region': classify_line(box, height, layout_boxes, layout_classes),
                })

            metrics = {'elapseMs': [round(float(step) * 1000, 1) for step in (elapse or [])]}
            if layout_ms is not None:
                metrics['layoutMs'] = layout_ms

            self._send_json(200, {
                'width': width,
                'height': height,
                'lines': lines,
                'metrics': metrics,
            })
        except Exception as error:  # noqa: BLE001 -- report every failure to the caller, don't swallow it
            self._send_json(500, {'error': f'Layout OCR failed: {error}'})

    def _send_json(self, status, body):
        payload = json.dumps(body).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)
