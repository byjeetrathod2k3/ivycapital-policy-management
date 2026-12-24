'use client';

import React, { useEffect, useState } from 'react';
import { Download, FileText, Loader2 } from 'lucide-react';
import { Modal } from './Primitives';

interface PreviewDoc {
  id: string;
  documentNumber?: string;
  title?: string;
  originalFileName?: string;
  mimeType?: string;
  sizeBytes?: number;
}

export function DocumentPreviewModal({
  doc,
  onClose,
}: {
  doc: PreviewDoc | null;
  onClose: () => void;
}) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [contentType, setContentType] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!doc) return;
    let active = true;
    let createdUrl: string | null = null;
    setLoading(true);
    setErr(null);
    setBlobUrl(null);

    fetch(`/api/v1/documents/${doc.id}/download`, { credentials: 'include' })
      .then(async (res) => {
        if (!res.ok) throw new Error(`Unable to load document (HTTP ${res.status})`);
        const ct = res.headers.get('content-type') || doc.mimeType || 'application/octet-stream';
        const blob = await res.blob();
        if (!active) return;
        createdUrl = URL.createObjectURL(blob);
        setContentType(ct);
        setBlobUrl(createdUrl);
      })
      .catch((e: any) => {
        if (active) setErr(e?.message || 'Failed to load document preview');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [doc?.id]);

  const isImage = contentType.startsWith('image/');
  const isPdf = contentType.includes('pdf');

  return (
    <Modal
      open={Boolean(doc)}
      onClose={onClose}
      title={
        doc
          ? `${doc.documentNumber || 'Document'} — ${doc.title || doc.originalFileName || 'Preview'}`
          : 'Document Preview'
      }
      maxWidth="max-w-3xl"
    >
      <div className="space-y-3">
        {loading && (
          <div className="h-64 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin" />
            Loading document preview...
          </div>
        )}
        {err && (
          <div className="p-4 text-xs bg-rose-50 border border-rose-200 text-rose-700 rounded">
            {err}
          </div>
        )}
        {!loading && !err && blobUrl && (
          <>
            {isImage ? (
              <div className="bg-slate-900 rounded-md p-3 flex items-center justify-center max-h-[65vh] overflow-auto">
                <img
                  src={blobUrl}
                  alt={doc?.title || 'Document preview'}
                  className="max-w-full max-h-[60vh] object-contain rounded"
                />
              </div>
            ) : isPdf ? (
              <iframe
                src={blobUrl}
                title={doc?.title || 'PDF Preview'}
                className="w-full h-[65vh] border border-slate-200 rounded bg-slate-50"
              />
            ) : (
              <div className="p-8 bg-slate-50 border border-slate-200 rounded text-center space-y-2">
                <FileText className="w-8 h-8 text-slate-400 mx-auto" />
                <div className="text-sm font-medium text-slate-800">
                  {doc?.originalFileName || doc?.title}
                </div>
                <div className="text-xs text-slate-500">
                  Inline preview is available for PDF & Image files ({contentType}).
                </div>
              </div>
            )}
          </>
        )}
        {doc && (
          <div className="flex items-center justify-between pt-2 border-t border-slate-200 text-xs">
            <span className="text-slate-500 font-mono">
              {doc.originalFileName} • {doc.sizeBytes ? `${(doc.sizeBytes / 1024).toFixed(1)} KB` : ''}
            </span>
            <a
              href={`/api/v1/documents/${doc.id}/download`}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium bg-slate-900 text-white rounded hover:bg-slate-800"
            >
              <Download className="w-3.5 h-3.5" />
              Download File
            </a>
          </div>
        )}
      </div>
    </Modal>
  );
}
