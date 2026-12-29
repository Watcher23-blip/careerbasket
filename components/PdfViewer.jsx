"use client";

import { useState, useEffect, useRef } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import "react-pdf/dist/Page/TextLayer.css";
import "react-pdf/dist/Page/AnnotationLayer.css";

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).toString();

function LazyPdfPage({ pageNumber, width, scrollRoot }) {
  const wrapperRef = useRef(null);
  const [shouldRender, setShouldRender] = useState(pageNumber <= 2);
  const [measuredHeight, setMeasuredHeight] = useState(null);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setShouldRender(true);
          } else {
            // Keep first page mounted and unmount far-away pages to save canvas memory
            if (pageNumber > 2) {
              setShouldRender(false);
            }
          }
        }
      },
      {
        root: scrollRoot || null,
        rootMargin: "600px 0px",
        threshold: 0,
      }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [pageNumber, scrollRoot]);

  const fallbackHeight = Math.max(300, Math.round(width * 1.414));

  return (
    <div
      ref={wrapperRef}
      className="w-full block"
      style={{ minHeight: measuredHeight || fallbackHeight }}
    >
      {shouldRender ? (
        <Page
          pageNumber={pageNumber}
          width={width}
          renderTextLayer={true}
          renderAnnotationLayer={false}
          onRenderSuccess={() => {
            if (wrapperRef.current) {
              const h = wrapperRef.current.getBoundingClientRect().height;
              if (h > 0) setMeasuredHeight(Math.round(h));
            }
          }}
        />
      ) : (
        <div
          className="w-full bg-zinc-50 flex items-center justify-center text-[10px] font-mono text-zinc-300 uppercase"
          style={{ height: measuredHeight || fallbackHeight }}
        >
          Page {pageNumber}
        </div>
      )}
    </div>
  );
}

export default function PdfViewer({ fileUrl }) {
  const [numPages, setNumPages] = useState(null);
  const [containerWidth, setContainerWidth] = useState(480);
  const [scrollRoot, setScrollRoot] = useState(null);

  useEffect(() => {
    const el = scrollRoot;
    if (!el) return;

    let debounceTimer = null;
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const nextWidth = Math.floor(entry.contentRect.width);
        if (nextWidth <= 0) continue;
        window.clearTimeout(debounceTimer);
        debounceTimer = window.setTimeout(() => {
          setContainerWidth((prev) =>
            Math.abs(nextWidth - prev) > 2 ? nextWidth : prev
          );
        }, 120);
      }
    });

    resizeObserver.observe(el);

    return () => {
      window.clearTimeout(debounceTimer);
      resizeObserver.disconnect();
    };
  }, [scrollRoot]);

  return (
    <div ref={setScrollRoot} className="w-full h-full overflow-y-auto">
      <Document
        file={fileUrl}
        onLoadSuccess={({ numPages }) => setNumPages(numPages)}
        loading={null}
      >
        {Array.from({ length: numPages || 0 }, (_, i) => (
          <LazyPdfPage
            key={i + 1}
            pageNumber={i + 1}
            width={containerWidth}
            scrollRoot={scrollRoot}
          />
        ))}
      </Document>
    </div>
  );
}
