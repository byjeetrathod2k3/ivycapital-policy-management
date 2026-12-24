'use client';

import React, { useEffect, useState } from 'react';
import { FileUp, UploadCloud, X } from 'lucide-react';
import { Modal, Select } from './Primitives';

export const ALLOWED_DOC_ACCEPT = '.png,.jpg,.jpeg,.pdf,image/png,image/jpeg,application/pdf';
const ALLOWED_MIME = new Set(['application/pdf', 'image/jpeg', 'image/png']);
const ALLOWED_EXT = /\.(pdf|png|jpg|jpeg)$/i;
const MAX_BYTES = 15 * 1024 * 1024;

export function validateDocumentFile(file: File | null | undefined): string | null {
  if (!file) return 'Please select a file.';
  if (!ALLOWED_EXT.test(file.name) || (file.type && !ALLOWED_MIME.has(file.type))) {
    return 'Unsupported file type. Only PNG, JPG, JPEG, and PDF files are allowed.';
  }
  if (file.size > MAX_BYTES) {
    return 'File exceeds the 15 MB maximum limit.';
  }
  return null;
}

const ALL_CATEGORIES = [
  { value: 'KYC_ID', label: 'Customer KYC / Aadhaar' },
  { value: 'PAN', label: 'PAN Card' },
  { value: 'RC_COPY', label: 'Vehicle RC Copy' },
  { value: 'PREVIOUS_POLICY', label: 'Previous Policy Copy' },
  { value: 'PROPERTY_DOCS', label: 'Property Documents' },
  { value: 'MEDICAL_REPORTS', label: 'Medical Reports' },
  { value: 'INSPECTION_REPORT', label: 'Inspection Report' },
  { value: 'PASSPORT_COPY', label: 'Passport Copy' },
  { value: 'INSURER_QUOTATION', label: 'Insurer Quotation' },
  { value: 'ISSUED_POLICY', label: 'Issued Policy Copy' },
  { value: 'PAYMENT_PROOF', label: 'Payment Proof / Receipt' },
  { value: 'CLAIM_EVIDENCE', label: 'Claim Evidence' },
  { value: 'OTHER', label: 'Other Document (Specify Title)' },
];

export function DocumentUploadModal({
  open,
  onClose,
  onSubmit,
  isPending,
  initialCategory = 'KYC_ID',
  lockCategory = false,
  replaceDoc = null,
  customerSelector,
  errorMessage,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    file: File;
    category: string;
    title: string;
    expiresAt?: string;
    verificationRemarks?: string;
    replaceDocumentId?: string;
  }) => void;
  isPending?: boolean;
  initialCategory?: string;
  lockCategory?: boolean;
  replaceDoc?: { id: string; documentNumber?: string; title?: string; category?: string } | null;
  customerSelector?: React.ReactNode;
  errorMessage?: string | null;
}) {
  const [category, setCategory] = useState(initialCategory);
  const [title, setTitle] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [remarks, setRemarks] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (!open) return;
    const cat = replaceDoc?.category || initialCategory || 'KYC_ID';
    setCategory(cat);
    setTitle(replaceDoc?.title || (cat !== 'OTHER' ? cat.replace(/_/g, ' ') : ''));
    setExpiresAt('');
    setRemarks('');
    setFile(null);
    setLocalError(null);
    setDragging(false);
  }, [open, initialCategory, replaceDoc?.id]);

  const handleFilePick = (picked: File | null | undefined) => {
    if (!picked) return;
    const err = validateDocumentFile(picked);
    if (err) {
      setLocalError(err);
      setFile(null);
      return;
    }
    setLocalError(null);
    setFile(picked);
    if (!title.trim() && category !== 'OTHER') {
      setTitle(category.replace(/_/g, ' '));
    }
  };

  const titleRequired = category === 'OTHER' || !lockCategory;
  const canSubmit = Boolean(file) && (!titleRequired || title.trim().length >= 2) && !isPending;
  const displayError = localError || errorMessage;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        replaceDoc
          ? `Replace Document (${replaceDoc.documentNumber || replaceDoc.category})`
          : category === 'OTHER'
          ? 'Upload Other Document'
          : `Upload ${category.replace(/_/g, ' ')}`
      }
    >
      <div className="space-y-3.5 text-sm">
        {displayError && (
          <div className="p-2.5 text-xs bg-rose-50 border border-rose-200 text-rose-700 rounded">
            {displayError}
          </div>
        )}

        {customerSelector}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Classification / Category *
            </label>
            {lockCategory || replaceDoc ? (
              <div className="px-3 py-2 text-xs font-mono font-semibold bg-slate-100 border border-slate-200 rounded text-slate-800">
                {category}
              </div>
            ) : (
              <Select
                value={category}
                onChange={(e) => {
                  const next = e.target.value;
                  setCategory(next);
                  if (next !== 'OTHER' && (!title || ALL_CATEGORIES.some((c) => c.value.replace(/_/g, ' ') === title))) {
                    setTitle(next.replace(/_/g, ' '));
                  } else if (next === 'OTHER') {
                    setTitle('');
                  }
                }}
                size="md"
              >
                {ALL_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </Select>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Document Title {titleRequired ? '*' : ''}
            </label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={category === 'OTHER' ? 'e.g. Driving License, PUC, NOC' : 'Document title'}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Expiry Date (Optional)
            </label>
            <input
              type="date"
              value={expiresAt}
              onChange={(e) => setExpiresAt(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Notes / Details (Optional)
            </label>
            <input
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="e.g. Front & back scanned copy"
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">
            File (PNG, JPG, JPEG, PDF only — Max 15 MB) *
          </label>
          <label
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              handleFilePick(e.dataTransfer.files?.[0]);
            }}
            className={`flex flex-col items-center justify-center gap-1.5 border-2 border-dashed rounded-md p-5 text-center cursor-pointer transition-colors ${
              dragging
                ? 'border-blue-500 bg-blue-50'
                : 'border-slate-300 bg-slate-50 hover:border-blue-400 hover:bg-slate-100/60'
            }`}
          >
            <UploadCloud className="w-6 h-6 text-blue-600" />
            {file ? (
              <div className="text-xs">
                <span className="font-semibold text-slate-900">{file.name}</span>{' '}
                <span className="text-slate-500 font-mono">
                  ({(file.size / 1024).toFixed(1)} KB)
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    setFile(null);
                  }}
                  className="ml-2 inline-flex items-center text-rose-600 hover:underline"
                >
                  <X className="w-3 h-3" /> Remove
                </button>
              </div>
            ) : (
              <>
                <span className="text-xs font-medium text-slate-700">
                  Drag & drop PNG, JPG, JPEG, or PDF here, or <span className="text-blue-700 underline">browse</span>
                </span>
                <span className="text-[11px] text-slate-400">
                  Word, TXT, and executable files are blocked
                </span>
              </>
            )}
            <input
              type="file"
              accept={ALLOWED_DOC_ACCEPT}
              className="hidden"
              onChange={(e) => {
                handleFilePick(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 text-xs border border-slate-300 rounded hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => {
              if (!file) return;
              onSubmit({
                file,
                category,
                title: title.trim() || category.replace(/_/g, ' '),
                expiresAt: expiresAt || undefined,
                verificationRemarks: remarks.trim() || undefined,
                replaceDocumentId: replaceDoc?.id,
              });
            }}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium bg-blue-700 text-white rounded hover:bg-blue-800 disabled:opacity-50"
          >
            <FileUp className="w-3.5 h-3.5" />
            {isPending ? 'Uploading...' : replaceDoc ? 'Replace Document' : 'Upload Document'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
