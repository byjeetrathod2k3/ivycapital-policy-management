import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { amountToIndianWords, formatIndianDecimal, toDecimal } from '@ivy/utilities';

export interface InvoiceCompanyProfile {
  companyName: string;
  address: string;
  cin: string;
  email: string;
  companyPan: string;
  bankHolderName: string;
  bankName: string;
  bankAccountNo: string;
  bankBranchIfsc: string;
  declaration: string;
  jurisdiction: string;
  computerGeneratedNote: string;
  proposalDocSubNote: string;
}

export const DEFAULT_INVOICE_COMPANY_PROFILE: InvoiceCompanyProfile = {
  companyName: 'IVY Capital LLP',
  address: 'H-414, Sumel Business Park -7\nNr. Soni Ni Chali, Rakhiyal Flyover,\nAhmedabad',
  cin: 'AAP-8545',
  email: 'info@ivycapitals.com',
  companyPan: 'AAHFI7120C',
  bankHolderName: 'IVY Capital LLP',
  bankName: 'IDFC BANK ( 100 445 20 809)',
  bankAccountNo: '10044520809',
  bankBranchIfsc: 'Maninagar & IDFB0040303',
  declaration:
    'We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.',
  jurisdiction: 'SUBJECT TO AHMEDABAD JURISDICTION',
  computerGeneratedNote: 'This is a Computer Generated Invoice',
  proposalDocSubNote: 'Claim Consultancy of Five Years',
};

export interface ServiceInvoicePdfData {
  invoiceNumber: string;
  invoiceDate: Date | string;
  customerName: string;
  customerAddressLines: string[];
  customerPan?: string | null;
  providerName?: string | null;
  policyNumber?: string | null;
  policyDueDate?: Date | string | null;
  totalInsurerPolicyAmount: string | number;
  proposalDocCharges: string | number;
  riskAssessmentCharges: string | number;
  otherServiceCharges: string | number;
  companyServiceTaxAmount: string | number;
  totalAmount: string | number;
  proposalDocSubNote?: string | null;
  profile?: Partial<InvoiceCompanyProfile>;
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatShortInvoiceDate(d: Date | string): string {
  const dt = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(dt.getTime())) return '';
  const ist = new Date(dt.getTime() + 330 * 60 * 1000);
  const dd = String(ist.getUTCDate()).padStart(2, '0');
  const mmm = MONTHS_SHORT[ist.getUTCMonth()];
  const yy = String(ist.getUTCFullYear()).slice(-2);
  return `${dd}-${mmm}-${yy}`;
}

function formatSlashDate(d: Date | string | null | undefined): string {
  if (!d) return '';
  const dt = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(dt.getTime())) return '';
  const ist = new Date(dt.getTime() + 330 * 60 * 1000);
  const dd = String(ist.getUTCDate()).padStart(2, '0');
  const mm = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = ist.getUTCFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function resolveFontSet(doc: PDFKit.PDFDocument) {
  const winFonts = 'C:\\Windows\\Fonts';
  const candidates = [
    {
      regular: path.join(winFonts, 'arial.ttf'),
      bold: path.join(winFonts, 'arialbd.ttf'),
      italic: path.join(winFonts, 'ariali.ttf'),
      boldItalic: path.join(winFonts, 'arialbi.ttf'),
    },
    {
      regular: path.join(winFonts, 'segoeui.ttf'),
      bold: path.join(winFonts, 'segoeuib.ttf'),
      italic: path.join(winFonts, 'segoeuii.ttf'),
      boldItalic: path.join(winFonts, 'segoeuiz.ttf'),
    },
  ];

  for (const c of candidates) {
    if (fs.existsSync(c.regular) && fs.existsSync(c.bold) && fs.existsSync(c.italic)) {
      doc.registerFont('Body', c.regular);
      doc.registerFont('BodyBold', c.bold);
      doc.registerFont('BodyItalic', c.italic);
      doc.registerFont('BodyBoldItalic', fs.existsSync(c.boldItalic) ? c.boldItalic : c.bold);
      return {
        regular: 'Body',
        bold: 'BodyBold',
        italic: 'BodyItalic',
        boldItalic: 'BodyBoldItalic',
        rupeeSymbol: '₹',
      };
    }
  }

  return {
    regular: 'Helvetica',
    bold: 'Helvetica-Bold',
    italic: 'Helvetica-Oblique',
    boldItalic: 'Helvetica-BoldOblique',
    rupeeSymbol: 'Rs.',
  };
}

export function renderServiceInvoicePdfBuffer(data: ServiceInvoicePdfData): Promise<Buffer> {
  const profile: InvoiceCompanyProfile = {
    ...DEFAULT_INVOICE_COMPANY_PROFILE,
    ...(data.profile || {}),
  };

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 36, size: 'A4' });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const fonts = resolveFontSet(doc);

    const left = 36;
    const width = 523.28;
    const right = left + width;
    const midX = 278;
    const colSlW = 26;
    const colAmtW = 96;
    const colPartX = left + colSlW;
    const colAmtX = right - colAmtW;

    // Title
    doc.font(fonts.bold).fontSize(12).fillColor('#000000').text('Service Invoice', left, 26, {
      width,
      align: 'center',
    });

    const boxTop = 44;
    const headerBottom = 132;
    const buyerBottom = 204;
    const tableHeaderBottom = 228;
    const totalTop = 588;
    const totalBottom = 610;
    const boxBottom = 748;

    // Outer rectangle
    doc.lineWidth(0.75).strokeColor('#000000').rect(left, boxTop, width, boxBottom - boxTop).stroke();

    // Header vertical split
    doc.moveTo(midX, boxTop).lineTo(midX, buyerBottom).stroke();

    // Right header Invoice No / Dated box
    const rightSubMidX = midX + (right - midX) / 2;
    doc.moveTo(midX, boxTop + 34).lineTo(right, boxTop + 34).stroke();
    doc.moveTo(rightSubMidX, boxTop).lineTo(rightSubMidX, boxTop + 34).stroke();

    // Logo + Company Info (Top Left)
    const logoPath = [
      path.resolve(process.cwd(), 'logo.png'),
      path.resolve(process.cwd(), 'apps/web/public/brand/logo.png'),
      path.resolve(process.cwd(), '../../apps/web/public/brand/logo.png'),
    ].find((p) => fs.existsSync(p));

    const compTextX = logoPath ? left + 66 : left + 6;
    if (logoPath) {
      try {
        doc.image(logoPath, left + 4, boxTop + 10, { width: 58 });
      } catch {
        // ignore invalid image
      }
    }

    doc.font(fonts.bold).fontSize(9.5).text(profile.companyName, compTextX, boxTop + 5, {
      width: midX - compTextX - 4,
    });
    const addrLines = profile.address.split(/\r?\n/).filter(Boolean);
    let compY = doc.y + 1;
    doc.font(fonts.regular).fontSize(8.2);
    for (const line of addrLines) {
      doc.text(line, compTextX, compY, { width: midX - compTextX - 4 });
      compY = doc.y;
    }
    if (profile.cin) {
      doc.text(`CIN: ${profile.cin}`, compTextX, compY, { width: midX - compTextX - 4 });
      compY = doc.y;
    }
    if (profile.email) {
      doc.text(`E-Mail : ${profile.email}`, compTextX, compY, { width: midX - compTextX - 4 });
    }

    // Invoice No & Dated (Top Right)
    doc.font(fonts.regular).fontSize(8).text('Invoice No.', midX + 5, boxTop + 4);
    doc.font(fonts.bold).fontSize(9).text(data.invoiceNumber, midX + 5, boxTop + 16, {
      width: rightSubMidX - midX - 8,
    });

    doc.font(fonts.regular).fontSize(8).text('Dated', rightSubMidX + 5, boxTop + 4);
    doc.font(fonts.bold).fontSize(9).text(formatShortInvoiceDate(data.invoiceDate), rightSubMidX + 5, boxTop + 16, {
      width: right - rightSubMidX - 8,
    });

    // Buyer (Bill to)
    doc.moveTo(left, headerBottom).lineTo(midX, headerBottom).stroke();
    doc.font(fonts.regular).fontSize(8).text('Buyer (Bill to)', left + 5, headerBottom + 4);
    doc.font(fonts.bold).fontSize(9.5).text(data.customerName.toUpperCase(), left + 5, headerBottom + 16, {
      width: midX - left - 10,
    });
    let buyerY = doc.y + 1;
    doc.font(fonts.regular).fontSize(8.2);
    for (const line of data.customerAddressLines.slice(0, 3)) {
      if (!line.trim()) continue;
      doc.text(line.trim(), left + 5, buyerY, { width: midX - left - 10 });
      buyerY = doc.y;
    }
    if (data.customerPan) {
      doc.text(`PAN/IT No    : ${data.customerPan}`, left + 5, Math.min(buyerY + 1, buyerBottom - 12));
    }

    // Particulars Table Lines
    doc.moveTo(left, buyerBottom).lineTo(right, buyerBottom).stroke();
    doc.moveTo(left, tableHeaderBottom).lineTo(right, tableHeaderBottom).stroke();
    doc.moveTo(colPartX, buyerBottom).lineTo(colPartX, totalBottom).stroke();
    doc.moveTo(colAmtX, buyerBottom).lineTo(colAmtX, totalBottom).stroke();
    doc.moveTo(left, totalTop).lineTo(right, totalTop).stroke();
    doc.moveTo(left, totalBottom).lineTo(right, totalBottom).stroke();

    // Table Headers
    doc.font(fonts.regular).fontSize(8.5);
    doc.text('Sl\nNo.', left + 2, buyerBottom + 3, { width: colSlW - 4, align: 'center' });
    doc.text('Particulars', colPartX + 4, buyerBottom + 7, { width: colAmtX - colPartX - 8, align: 'center' });
    doc.text('Amount', colAmtX + 4, buyerBottom + 7, { width: colAmtW - 8, align: 'center' });

    // Build Line Items
    const items: Array<{ title: string; subtitles: string[]; amount: string }> = [];

    if (toDecimal(data.totalInsurerPolicyAmount).gt(0)) {
      const subs: string[] = [];
      if (data.policyNumber) subs.push(`Policy No.:${data.policyNumber}`);
      const dueStr = formatSlashDate(data.policyDueDate);
      if (dueStr) subs.push(`Due Date:${dueStr}`);
      items.push({
        title: data.providerName || 'Insurance Policy Premium',
        subtitles: subs,
        amount: formatIndianDecimal(data.totalInsurerPolicyAmount),
      });
    }

    if (toDecimal(data.proposalDocCharges).gt(0)) {
      const sub = data.proposalDocSubNote || profile.proposalDocSubNote;
      items.push({
        title: 'Proposal & Documentation Charges Including',
        subtitles: sub ? [sub] : [],
        amount: formatIndianDecimal(data.proposalDocCharges),
      });
    }

    if (toDecimal(data.riskAssessmentCharges).gt(0)) {
      items.push({
        title: 'Risk Assessment Charges',
        subtitles: [],
        amount: formatIndianDecimal(data.riskAssessmentCharges),
      });
    }

    if (toDecimal(data.otherServiceCharges).gt(0)) {
      items.push({
        title: 'Other Company Service Charges',
        subtitles: [],
        amount: formatIndianDecimal(data.otherServiceCharges),
      });
    }

    if (toDecimal(data.companyServiceTaxAmount).gt(0)) {
      items.push({
        title: 'Service GST',
        subtitles: [],
        amount: formatIndianDecimal(data.companyServiceTaxAmount),
      });
    }

    let rowY = tableHeaderBottom + 6;
    items.forEach((item, idx) => {
      if (rowY > totalTop - 24) return;
      doc.font(fonts.regular).fontSize(9).text(String(idx + 1), left + 2, rowY, {
        width: colSlW - 4,
        align: 'center',
      });
      doc.font(fonts.bold).fontSize(9.5).text(item.title, colPartX + 8, rowY, {
        width: colAmtX - colPartX - 16,
      });
      doc.font(fonts.bold).fontSize(9.5).text(item.amount, colAmtX + 4, rowY, {
        width: colAmtW - 10,
        align: 'right',
      });
      rowY = doc.y + 1;
      for (const sub of item.subtitles) {
        doc.font(fonts.italic).fontSize(8.5).text(sub, colPartX + 8, rowY, {
          width: colAmtX - colPartX - 16,
        });
        rowY = doc.y + 1;
      }
      rowY += 5;
    });

    // Total Row
    doc.font(fonts.regular).fontSize(9).text('Total', colPartX + 4, totalTop + 6, {
      width: colAmtX - colPartX - 10,
      align: 'right',
    });
    doc.font(fonts.bold).fontSize(10.5).text(
      `${fonts.rupeeSymbol} ${formatIndianDecimal(data.totalAmount)}`,
      colAmtX + 4,
      totalTop + 5,
      { width: colAmtW - 10, align: 'right' },
    );

    // Amount in words
    doc.font(fonts.regular).fontSize(8.2).text('Amount Chargeable (in words)', left + 5, totalBottom + 4);
    doc.font(fonts.italic).fontSize(8).text('E. & O.E', right - 54, totalBottom + 4, {
      width: 48,
      align: 'right',
    });
    doc.font(fonts.bold).fontSize(9.5).text(amountToIndianWords(data.totalAmount), left + 5, totalBottom + 16, {
      width: width - 10,
    });

    // Company PAN & Bank Details
    const bankTop = 650;
    doc.font(fonts.regular).fontSize(8.5).text("Company's PAN", left + 5, bankTop + 14);
    doc.font(fonts.bold).fontSize(8.5).text(`: ${profile.companyPan}`, left + 102, bankTop + 14);

    doc.font(fonts.regular).fontSize(8.2).text("Company's Bank Details", midX - 2, bankTop);
    const bankRows: Array<[string, string]> = [
      ["A/c Holder's Name", profile.bankHolderName],
      ['Bank Name', profile.bankName],
      ['A/c No.', profile.bankAccountNo],
      ['Branch & IFS Code', profile.bankBranchIfsc],
    ];
    let by = bankTop + 11;
    for (const [label, val] of bankRows) {
      doc.font(fonts.regular).fontSize(8.2).text(label, midX - 2, by, { width: 82 });
      doc.font(fonts.bold).fontSize(8.2).text(`: ${val}`, midX + 80, by, { width: right - (midX + 84) });
      by += 10.5;
    }

    // Declaration & Authorised Signatory
    const declTop = 696;
    doc.font(fonts.regular).fontSize(8.2).text('Declaration', left + 5, declTop + 2, { underline: true });
    doc.font(fonts.regular).fontSize(8).text(profile.declaration, left + 5, declTop + 13, {
      width: midX - left - 16,
    });

    doc.rect(midX - 2, declTop, right - (midX - 2), boxBottom - declTop).stroke();
    doc.font(fonts.bold).fontSize(8.5).text(`for ${profile.companyName}`, midX + 4, declTop + 4, {
      width: right - midX - 10,
      align: 'right',
    });
    doc.font(fonts.regular).fontSize(8.5).text('Authorised Signatory', midX + 4, boxBottom - 13, {
      width: right - midX - 10,
      align: 'right',
    });

    // Footer centered lines below outer border
    doc.font(fonts.regular).fontSize(8.5).text(profile.jurisdiction, left, boxBottom + 5, {
      width,
      align: 'center',
    });
    doc.font(fonts.regular).fontSize(8).text(profile.computerGeneratedNote, left, boxBottom + 20, {
      width,
      align: 'center',
    });

    doc.end();
  });
}
