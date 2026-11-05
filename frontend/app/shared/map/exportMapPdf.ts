// Export what is on a Leaflet map as an A4 landscape PDF: title, the map image, a legend of the
// layers shown, the clip area, scale and date. Tiles must allow CORS (Esri, OSM, Carto and our
// GeoServer all send Access-Control-Allow-Origin: *).
import type L from "leaflet";

export type PdfLegendItem = { label: string; color: string; detail?: string };

export type MapPdfOptions = {
  /** the element that wraps the map (MapShell's outer div) */
  element: HTMLElement;
  map?: L.Map | null;
  title: string;
  subtitle?: string;
  legend: PdfLegendItem[];
  /** e.g. "Zones A, B" / "Drawn polygon" / "No clip (full extent)" */
  clipLabel?: string;
  fileName?: string;
};

const LOGO_LEFT = "/Images/export/logo_iitbhu.png";
const LOGO_RIGHT = "/Images/export/right1_slcr.png";

async function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** Redraws an image at most `maxH` px tall so it embeds small. */
function shrink(img: HTMLImageElement | null, maxH = 160): HTMLCanvasElement | HTMLImageElement | null {
  if (!img || img.height <= maxH) return img;
  const canvas = document.createElement("canvas");
  canvas.height = maxH;
  canvas.width = Math.round(img.width * (maxH / img.height));
  canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** Nice round scale-bar length (km) for the map's current zoom, measured across the middle. */
function scaleFor(map: L.Map, barMaxMm: number, mapWidthMm: number) {
  const size = map.getSize();
  const y = size.y / 2;
  const left = map.containerPointToLatLng([0, y] as any);
  const right = map.containerPointToLatLng([size.x, y] as any);
  const metersAcross = left.distanceTo(right);
  const metersPerMm = metersAcross / mapWidthMm;
  const maxMeters = metersPerMm * barMaxMm;
  const pow = 10 ** Math.floor(Math.log10(maxMeters));
  const nice = [5, 2, 1].map((m) => m * pow).find((v) => v <= maxMeters) ?? pow;
  return { meters: nice, mm: nice / metersPerMm };
}

export async function exportMapPdf(opts: MapPdfOptions) {
  const [{ toJpeg }, { jsPDF }] = await Promise.all([import("html-to-image"), import("jspdf")]);
  const { element, map } = opts;

  // leave the on-map buttons, popovers and hints out of the picture
  // JPEG keeps a full-page map at print quality to a few MB (PNG runs to 20 MB+)
  const dataUrl = await toJpeg(element, {
    pixelRatio: 2,
    quality: 0.9,
    backgroundColor: "#ffffff",
    cacheBust: false,
    filter: (node) => {
      if (!(node instanceof HTMLElement)) return true;
      if (node.dataset?.exportIgnore !== undefined) return false;
      const cls = node.classList;
      return !(cls?.contains("leaflet-control-container") || cls?.contains("leaflet-popup-pane"));
    },
  });

  const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const W = pdf.internal.pageSize.getWidth();
  const H = pdf.internal.pageSize.getHeight();
  const M = 10;

  // header (logos scaled to print size: jsPDF stores PNGs as raw pixels, a full-size logo adds ~10 MB)
  const [logoL, logoR] = await Promise.all([loadImage(LOGO_LEFT).then(shrink), loadImage(LOGO_RIGHT).then(shrink)]);
  if (logoL) pdf.addImage(logoL, "PNG", M, 6, 14 * (logoL.width / logoL.height), 14);
  if (logoR) {
    const w = 14 * (logoR.width / logoR.height);
    pdf.addImage(logoR, "PNG", W - M - w, 6, w, 14);
  }
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(15);
  pdf.setTextColor(15, 23, 42);
  pdf.text(opts.title, W / 2, 12, { align: "center", maxWidth: W - 90 });
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(9);
  pdf.setTextColor(100, 116, 139);
  pdf.text(opts.subtitle || "Smart Laboratory on Clean Rivers · Decision Support System", W / 2, 18, { align: "center" });

  // map frame, sized to the screenshot's aspect ratio
  const legendW = 62;
  const top = 24;
  const boxW = W - 2 * M - legendW - 4;
  const boxH = H - top - 14;
  const img = await loadImage(dataUrl);
  const ratio = img ? img.width / img.height : boxW / boxH;
  let mapW = boxW;
  let mapH = boxW / ratio;
  if (mapH > boxH) { mapH = boxH; mapW = boxH * ratio; }
  pdf.addImage(dataUrl, "JPEG", M, top, mapW, mapH);
  pdf.setDrawColor(148, 163, 184);
  pdf.setLineWidth(0.3);
  pdf.rect(M, top, mapW, mapH);

  // north arrow
  const nx = M + mapW - 9;
  const ny = top + 6;
  pdf.setFillColor(255, 255, 255);
  pdf.circle(nx, ny + 3, 5.5, "F");
  pdf.setFillColor(15, 23, 42);
  pdf.triangle(nx, ny - 1, nx - 2.4, ny + 5, nx + 2.4, ny + 5, "F");
  pdf.setFontSize(7);
  pdf.setTextColor(15, 23, 42);
  pdf.text("N", nx, ny + 8.3, { align: "center" });

  // scale bar
  if (map) {
    const { meters, mm } = scaleFor(map, 35, mapW);
    const sx = M + 5;
    const sy = top + mapH - 6;
    pdf.setFillColor(255, 255, 255);
    pdf.rect(sx - 2, sy - 5, mm + 4 + 14, 8, "F");
    pdf.setFillColor(15, 23, 42);
    pdf.rect(sx, sy, mm / 2, 1.4, "F");
    pdf.setDrawColor(15, 23, 42);
    pdf.rect(sx + mm / 2, sy, mm / 2, 1.4);
    pdf.setFontSize(7);
    pdf.text(meters >= 1000 ? `${meters / 1000} km` : `${meters} m`, sx + mm + 2, sy + 1.5);
  }

  // legend column
  const lx = M + mapW + 4;
  let ly = top + 2;
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(10);
  pdf.setTextColor(15, 23, 42);
  pdf.text("Legend", lx, ly + 3);
  ly += 8;
  pdf.setFontSize(8);
  if (!opts.legend.length) {
    pdf.setFont("helvetica", "italic");
    pdf.setTextColor(100, 116, 139);
    pdf.text("No data layers shown", lx, ly);
    ly += 6;
  }
  for (const item of opts.legend) {
    if (ly > H - 40) { pdf.text(`+ ${opts.legend.length} layers total`, lx, ly); ly += 5; break; }
    pdf.setFillColor(item.color);
    pdf.rect(lx, ly - 2.6, 3.4, 3.4, "F");
    pdf.setFont("helvetica", "normal");
    pdf.setTextColor(30, 41, 59);
    const lines = pdf.splitTextToSize(item.label, legendW - 7) as string[];
    pdf.text(lines.slice(0, 2), lx + 5, ly);
    ly += 3.6 * Math.min(2, lines.length);
    if (item.detail) {
      pdf.setTextColor(100, 116, 139);
      pdf.setFontSize(7);
      pdf.text(pdf.splitTextToSize(item.detail, legendW - 7).slice(0, 1), lx + 5, ly);
      pdf.setFontSize(8);
      ly += 3.4;
    }
    ly += 1.8;
  }

  ly = Math.max(ly + 4, H - 44);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(8);
  pdf.setTextColor(15, 23, 42);
  pdf.text("Clip area", lx, ly);
  pdf.setFont("helvetica", "normal");
  pdf.setTextColor(51, 65, 85);
  pdf.text(pdf.splitTextToSize(opts.clipLabel || "No clip (full extent)", legendW - 2).slice(0, 3), lx, ly + 4);
  if (map) {
    const b = map.getBounds();
    pdf.setFont("helvetica", "bold");
    pdf.setTextColor(15, 23, 42);
    pdf.text("Extent (WGS 84)", lx, ly + 17);
    pdf.setFont("helvetica", "normal");
    pdf.setTextColor(51, 65, 85);
    pdf.setFontSize(7);
    pdf.text(`Lat ${b.getSouth().toFixed(4)} – ${b.getNorth().toFixed(4)}`, lx, ly + 21);
    pdf.text(`Lng ${b.getWest().toFixed(4)} – ${b.getEast().toFixed(4)}`, lx, ly + 25);
  }

  // footer
  pdf.setFontSize(7);
  pdf.setTextColor(100, 116, 139);
  pdf.text(`Generated ${new Date().toLocaleString()}`, M, H - 5);
  pdf.text("Basemap © Esri / OpenStreetMap contributors", W - M, H - 5, { align: "right" });

  pdf.save(opts.fileName || `${opts.title.replace(/[^\w-]+/g, "_").slice(0, 60) || "map"}.pdf`);
}
