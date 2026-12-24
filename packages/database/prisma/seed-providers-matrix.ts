import { PrismaClient } from '@prisma/client';
import { encryptSensitiveValue } from '@ivy/utilities';

interface CredentialSeed {
  label: string;
  username: string;
  secret: string;
  portalUrl?: string;
  codeOwner?: string;
  agencyCode?: string;
  secondarySecret?: string;
  notes?: string;
}

interface ProviderSeed {
  providerCode: string;
  name: string;
  integrationMode: 'ASSISTED_PORTAL' | 'MANUAL' | 'OFFICIAL_API';
  portalUrl: string;
  contactEmail?: string;
  supportedCategories: string[];
  submissionInstructions: string;
  credentials: CredentialSeed[];
}

const PROVIDERS_MATRIX: ProviderSeed[] = [
  {
    providerCode: 'ITGI_IFFCO_TOKIO',
    name: 'IFFCO-TOKIO General Insurance (ITGI)',
    integrationMode: 'ASSISTED_PORTAL',
    portalUrl: 'https://partner.iffcotokio.co.in/#/login',
    contactEmail: 'healthclaimsenquiry@itgi.co.in',
    supportedCategories: ['CAR', 'TWO_WHEELER', 'COMMERCIAL_VEHICLE', 'HEALTH', 'MARINE', 'PROPERTY', 'FIRE'],
    submissionInstructions:
      'Use Partner Portal (https://partner.iffcotokio.co.in/#/login), BIMA App, E-Marine Portal, or Health Claim Tracking (https://mediclaims.iffcotokio.co.in/prweb/app/default/wyMqhP6FMi-sA5k-0rMbLgasSNSFdC4q*/!STANDARD).',
    credentials: [
      {
        label: 'IFFCO-TOKIO Partner Portal — DHAVALBHAI (C0000063)',
        username: '51001790',
        secret: 'Soleos@8520',
        secondarySecret: 'Soleos@8520',
        portalUrl: 'https://partner.iffcotokio.co.in/#/login',
        codeOwner: 'DHAVALBHAI',
        agencyCode: 'C0000063',
      },
      {
        label: 'IFFCO-TOKIO Partner Portal — IMD',
        username: 'IMD75534',
        secret: 'Ivy@2024',
        portalUrl: 'https://partner.iffcotokio.co.in/#/login',
      },
      {
        label: 'IFFCO-TOKIO Partner Portal — ITG',
        username: 'ITG12727',
        secret: 'Naksh@123',
        secondarySecret: 'Password@789',
        portalUrl: 'https://partner.iffcotokio.co.in/#/login',
      },
      {
        label: 'ITGI BIMA APP',
        username: '51001790',
        secret: 'Soleos@8520',
        portalUrl: 'https://partner.iffcotokio.co.in/#/login',
      },
      {
        label: 'IFFCO-TOKIO Partner Portal — HIRALBEN (C0000202)',
        username: 'C0000202',
        secret: 'Ivy@1407',
        secondarySecret: 'Soleos@8520',
        portalUrl: 'https://partner.iffcotokio.co.in/#/login',
        codeOwner: 'HIRALBEN',
        agencyCode: 'C0000202',
      },
      {
        label: 'ITGI E-MARINE PORTAL',
        username: 'CL-31992778',
        secret: 'Ivycapital@123',
        portalUrl: 'https://partner.iffcotokio.co.in/#/login',
      },
      {
        label: 'ITGI Health Claim Tracking Portal',
        username: 'healthclaimsenquiry@itgi.co.in',
        secret: 'Iffco@123',
        portalUrl:
          'https://mediclaims.iffcotokio.co.in/prweb/app/default/wyMqhP6FMi-sA5k-0rMbLgasSNSFdC4q*/!STANDARD',
      },
    ],
  },
  {
    providerCode: 'CARE_HEALTH',
    name: 'Care Health Insurance',
    integrationMode: 'ASSISTED_PORTAL',
    portalUrl: 'https://faveo.careinsurance.com/NewFaveo/#auth/login',
    supportedCategories: ['HEALTH', 'TRAVEL'],
    submissionInstructions: 'Login to Faveo Partner Portal for health & travel quotes and policy issuance.',
    credentials: [
      {
        label: 'Care Faveo Portal — DHAVALBHAI (20156253)',
        username: '20156253',
        secret: 'Soleos@8520',
        portalUrl: 'https://faveo.careinsurance.com/NewFaveo/#auth/login',
        codeOwner: 'DHAVALBHAI',
        agencyCode: '20156253',
      },
    ],
  },
  {
    providerCode: 'HDFC_LIFE',
    name: 'HDFC Life Insurance',
    integrationMode: 'ASSISTED_PORTAL',
    portalUrl: 'https://salesdiary.hdfclife.com/',
    supportedCategories: ['LIFE', 'TERM_LIFE'],
    submissionInstructions: 'Use HDFC Life SalesDiary Portal for life insurance proposals and policy tracking.',
    credentials: [
      {
        label: 'HDFC Life SalesDiary Portal',
        username: 'A00863410',
        secret: 'Soleos@8520',
        portalUrl: 'https://salesdiary.hdfclife.com/',
      },
    ],
  },
  {
    providerCode: 'OIC',
    name: 'The Oriental Insurance Co. Ltd. (OIC)',
    integrationMode: 'ASSISTED_PORTAL',
    portalUrl: 'https://orientalinsurance.org.in/web/guest/sign-in?userTypeId=002',
    supportedCategories: ['CAR', 'TWO_WHEELER', 'COMMERCIAL_VEHICLE', 'HEALTH', 'FIRE', 'PROPERTY', 'MARINE'],
    submissionInstructions:
      'Primary Portal: https://orientalinsurance.org.in/web/guest/sign-in?userTypeId=002 (Main site: http://www.orientalinsurance.org.in/).',
    credentials: [
      {
        label: 'OIC Agent Portal — SONALBEN (BA0000148575)',
        username: 'BA0000148575',
        secret: 'C6wDq8Q9',
        secondarySecret: 'Ivy@1234',
        portalUrl: 'https://orientalinsurance.org.in/web/guest/sign-in?userTypeId=002',
        codeOwner: 'SONALBEN',
        agencyCode: 'BA0000148575',
      },
    ],
  },
  {
    providerCode: 'STAR_HEALTH',
    name: 'Star Health & Allied Insurance',
    integrationMode: 'ASSISTED_PORTAL',
    portalUrl: 'https://atom.starhealth.in/login',
    supportedCategories: ['HEALTH', 'TRAVEL'],
    submissionInstructions:
      'Use Atom Portal (https://atom.starhealth.in/login) or AtomPro SSO (https://atompro.starhealth.in/sso/login, OTP-based).',
    credentials: [
      {
        label: 'Star Atom Portal — SONALBEN (BA0000453040)',
        username: 'BA0000453040',
        secret: 'Kotak@12345',
        portalUrl: 'https://atom.starhealth.in/login',
        codeOwner: 'SONALBEN',
        agencyCode: 'BA0000453040',
      },
      {
        label: 'Star AtomPro SSO (OTP) — SONALBEN (BA0000453040)',
        username: 'BA0000453040',
        secret: 'OTP',
        portalUrl: 'https://atompro.starhealth.in/sso/login',
        codeOwner: 'SONALBEN',
        agencyCode: 'BA0000453040',
        notes: 'OTP-based SSO authentication',
      },
    ],
  },
  {
    providerCode: 'SBI_GENERAL',
    name: 'SBI General Insurance',
    integrationMode: 'ASSISTED_PORTAL',
    portalUrl: 'https://dip.sbigeneral.in/Login/LoginSBI',
    supportedCategories: ['CAR', 'TWO_WHEELER', 'COMMERCIAL_VEHICLE', 'HEALTH', 'PROPERTY', 'FIRE'],
    submissionInstructions: 'Login to SBI General DIP Portal with code SBG0539579.',
    credentials: [
      {
        label: 'SBI General DIP Portal (SBG0539579)',
        username: '539579',
        secret: 'Pass@123',
        portalUrl: 'https://dip.sbigeneral.in/Login/LoginSBI',
        agencyCode: 'SBG0539579',
      },
    ],
  },
  {
    providerCode: 'TATA_AIG',
    name: 'Tata AIG General Insurance',
    integrationMode: 'ASSISTED_PORTAL',
    portalUrl: 'http://sellonline.tataaig.com/',
    supportedCategories: ['CAR', 'TWO_WHEELER', 'HEALTH', 'TRAVEL', 'MARINE', 'BUSINESS'],
    submissionInstructions: 'Login to Tata AIG SellOnline (OTP-based authentication) under code AIG6826K.',
    credentials: [
      {
        label: 'Tata AIG SellOnline (OTP) — JAYSHRIBEN (AIG6826K)',
        username: '1458790000',
        secret: 'OTP BASE',
        portalUrl: 'http://sellonline.tataaig.com/',
        codeOwner: 'JAYSHRIBEN',
        agencyCode: 'AIG6826K',
        notes: 'OTP-based login',
      },
    ],
  },
  {
    providerCode: 'TATA_AIA',
    name: 'Tata AIA Life Insurance',
    integrationMode: 'ASSISTED_PORTAL',
    portalUrl: 'https://siddhi-insurance.tataaia.com/distribution/login',
    supportedCategories: ['LIFE', 'TERM_LIFE'],
    submissionInstructions: 'Login to Tata AIA Siddhi Distribution Portal.',
    credentials: [
      {
        label: 'Tata AIA Siddhi Portal — HIRANGIBEN',
        username: '9358256',
        secret: 'Ivycapital@123',
        portalUrl: 'https://siddhi-insurance.tataaia.com/distribution/login',
        codeOwner: 'HIRANGIBEN',
      },
    ],
  },
  {
    providerCode: 'LIBERTY_GENERAL',
    name: 'Liberty General Insurance Ltd.',
    integrationMode: 'ASSISTED_PORTAL',
    portalUrl: 'https://partnerfirst.libertyinsurance.in/',
    supportedCategories: ['CAR', 'TWO_WHEELER', 'COMMERCIAL_VEHICLE', 'HEALTH'],
    submissionInstructions: 'Login to Liberty PartnerFirst Portal.',
    credentials: [
      {
        label: 'Liberty PartnerFirst — HIRANGIBEN (POS1018108)',
        username: 'POS1018108',
        secret: 'Ivycapital@123',
        portalUrl: 'https://partnerfirst.libertyinsurance.in/',
        codeOwner: 'HIRANGIBEN',
        agencyCode: 'POS1018108',
      },
    ],
  },
  {
    providerCode: 'HDFC_ERGO',
    name: 'HDFC ERGO General & Health Insurance',
    integrationMode: 'ASSISTED_PORTAL',
    portalUrl: 'https://ams.hdfcergo.com/',
    supportedCategories: ['CAR', 'TWO_WHEELER', 'HEALTH', 'PROPERTY', 'FIRE', 'TRAVEL', 'BUSINESS'],
    submissionInstructions: 'Login to HDFC ERGO AMS Portal for Health & General Insurance proposals.',
    credentials: [
      {
        label: 'HDFC ERGO Health AMS — PARTHBHAI',
        username: 'AG212597',
        secret: 'Hdfc#498',
        portalUrl: 'https://ams.hdfcergo.com/',
        codeOwner: 'PARTHBHAI',
        agencyCode: '2.02105E+11',
      },
    ],
  },
  {
    providerCode: 'ICICI_LOMBARD',
    name: 'ICICI Lombard General Insurance',
    integrationMode: 'ASSISTED_PORTAL',
    portalUrl: 'https://nysa.icicilombard.com/#/login',
    supportedCategories: ['CAR', 'TWO_WHEELER', 'COMMERCIAL_VEHICLE', 'HEALTH', 'PROPERTY', 'TRAVEL', 'MARINE', 'BUSINESS'],
    submissionInstructions:
      'Login to NYSA Portal (https://nysa.icicilombard.com/#/login) using the LOB-specific credentials for PARTHBHAI (IM-1883454) or RASHMIBEN (202147484213 / ILG53720).',
    credentials: [
      {
        label: 'SME NEW — PARTHBHAI (IM-1883454)',
        username: 'IM-1883454',
        secret: '5v2hwa0o',
        portalUrl: 'https://nysa.icicilombard.com/#/login',
        codeOwner: 'PARTHBHAI',
        agencyCode: 'IM-1883454',
      },
      {
        label: 'SME NEW Sub — PARTHBHAI (IM-1883454)',
        username: 'IM-1883454-001',
        secret: 'MAYU@120724',
        portalUrl: 'https://nysa.icicilombard.com/#/login',
        codeOwner: 'PARTHBHAI',
        agencyCode: 'IM-1883454',
      },
      {
        label: 'Travel NEW — PARTHBHAI (IM-1883454)',
        username: 'IM-1960181',
        secret: '06by85nh',
        portalUrl: 'https://nysa.icicilombard.com/#/login',
        codeOwner: 'PARTHBHAI',
        agencyCode: 'IM-1883454',
      },
      {
        label: 'Motor — PARTHBHAI (IM-1883454)',
        username: 'IM-1204724',
        secret: 'swbu',
        portalUrl: 'https://nysa.icicilombard.com/#/login',
        codeOwner: 'PARTHBHAI',
        agencyCode: 'IM-1883454',
      },
      {
        label: 'Health New — PARTHBHAI (IM-1883454)',
        username: 'IM-1288415',
        secret: 'lombard123',
        portalUrl: 'https://nysa.icicilombard.com/#/login',
        codeOwner: 'PARTHBHAI',
        agencyCode: 'IM-1883454',
      },
      {
        label: 'SME — RASHMIBEN (ILG53720)',
        username: 'IM-807555',
        secret: 'icici123',
        portalUrl: 'https://nysa.icicilombard.com/#/login',
        codeOwner: 'RASHMIBEN',
        agencyCode: '202147484213 / ILG53720',
        notes: 'shyambhai - 1012087',
      },
      {
        label: 'SME Sub — RASHMIBEN (ILG53720)',
        username: 'IM-807555-001',
        secret: 'MAYU@050824',
        portalUrl: 'https://nysa.icicilombard.com/#/login',
        codeOwner: 'RASHMIBEN',
        agencyCode: '202147484213 / ILG53720',
      },
      {
        label: 'Motor — RASHMIBEN (ILG53720)',
        username: 'IM-856984',
        secret: 'icici123',
        portalUrl: 'https://nysa.icicilombard.com/#/login',
        codeOwner: 'RASHMIBEN',
        agencyCode: '202147484213 / ILG53720',
      },
      {
        label: 'Motor Sub — RASHMIBEN (ILG53720)',
        username: 'IM-856984-001',
        secret: '3IX8]35xq',
        portalUrl: 'https://nysa.icicilombard.com/#/login',
        codeOwner: 'RASHMIBEN',
        agencyCode: '202147484213 / ILG53720',
        notes: 'mj',
      },
      {
        label: 'Travel — RASHMIBEN (ILG53720)',
        username: 'IM-1025488',
        secret: 'hdfc1236',
        portalUrl: 'https://nysa.icicilombard.com/#/login',
        codeOwner: 'RASHMIBEN',
        agencyCode: '202147484213 / ILG53720',
      },
      {
        label: 'Health — RASHMIBEN (ILG53720)',
        username: 'IM-806581-001',
        secret: 'MAYU@130824',
        portalUrl: 'https://nysa.icicilombard.com/#/login',
        codeOwner: 'RASHMIBEN',
        agencyCode: '202147484213 / ILG53720',
      },
    ],
  },
  {
    providerCode: 'GO_DIGIT',
    name: 'Go Digit General Insurance',
    integrationMode: 'ASSISTED_PORTAL',
    portalUrl: 'https://plus.godigit.com/',
    supportedCategories: ['CAR', 'TWO_WHEELER', 'COMMERCIAL_VEHICLE', 'HEALTH', 'TRAVEL', 'PROPERTY'],
    submissionInstructions:
      'Login via DigitPlus SSO (https://plus.godigit.com/) under PAYALBEN (Code: 1139656).',
    credentials: [
      {
        label: 'DigitPlus Portal — PAYALBEN (1139656)',
        username: '62384810',
        secret: 'Ivy@56241',
        portalUrl:
          'https://accounts.godigit.com/auth/realms/ABS-21/protocol/openid-connect/auth?client_id=DigitPlus&redirect_uri=https%3A%2F%2Fplus.godigit.com%2F%23%2Fhome&state=d5825853-5e3b-4a51-96fe-365dea737562&response_mode=fragment&response_type=code&scope=openid&nonce=a467de98-05a5-4345-815c-40ca1af5464d&code_challenge=UqZTV30BmKRD1_vdq28VEbkCw7Lg8Xy7gi_5tbQLVxA&code_challenge_method=S256',
        codeOwner: 'PAYALBEN',
        agencyCode: '1139656',
      },
    ],
  },
  {
    providerCode: 'UNIVERSAL_SOMPO',
    name: 'Universal Sompo General Insurance',
    integrationMode: 'ASSISTED_PORTAL',
    portalUrl: 'https://agencyforce.universalsompo.com/',
    supportedCategories: ['CAR', 'TWO_WHEELER', 'COMMERCIAL_VEHICLE', 'HEALTH', 'PROPERTY', 'FIRE'],
    submissionInstructions:
      'Use AgencyForce (https://agencyforce.universalsompo.com/) or Motor IMD Portal (https://www.universal-sompo.co.in/IMDPortal/index.aspx).',
    credentials: [
      {
        label: 'AgencyForce Portal — MEHULBHAI',
        username: '2.00849E+11',
        secret: 'Ivycapital@123',
        portalUrl: 'https://agencyforce.universalsompo.com/',
        codeOwner: 'MEHULBHAI',
        agencyCode: '2.00849E+11',
      },
      {
        label: 'Universal Sompo Motor IMD — MEHULBHAI',
        username: 'PATEL0001',
        secret: 'Bhautik@1996',
        secondarySecret: 'pass123$',
        portalUrl: 'https://www.universal-sompo.co.in/IMDPortal/index.aspx',
        codeOwner: 'MEHULBHAI',
      },
    ],
  },
  {
    providerCode: 'INSURANCE_DEKHO',
    name: 'InsuranceDekho (POSP Aggregator)',
    integrationMode: 'ASSISTED_PORTAL',
    portalUrl: 'https://pos.idedge.in/core/home',
    supportedCategories: ['CAR', 'TWO_WHEELER', 'COMMERCIAL_VEHICLE', 'HEALTH', 'LIFE'],
    submissionInstructions: 'Multi-insurer POSP quoting via InsuranceDekho (OTP login).',
    credentials: [
      {
        label: 'InsuranceDekho POS (OTP) — HEMANTBHAI (GID136480)',
        username: '9998975049',
        secret: 'OTP',
        portalUrl: 'https://pos.idedge.in/core/home',
        codeOwner: 'HEMANTBHAI',
        agencyCode: 'GID136480',
        notes: 'OTP login; GID136480 - CODE',
      },
    ],
  },
  {
    providerCode: 'IAND_APP',
    name: 'iAND App (iM POWER)',
    integrationMode: 'ASSISTED_PORTAL',
    portalUrl: 'https://andapp.in/login/login',
    supportedCategories: ['CAR', 'TWO_WHEELER', 'COMMERCIAL_VEHICLE', 'HEALTH'],
    submissionInstructions: 'Login to iAND App / iM POWER (OTP-based authentication).',
    credentials: [
      {
        label: 'iAND App (OTP) — HEMANTBHAI (3801000669)',
        username: '9737094441',
        secret: 'OTP',
        portalUrl: 'https://andapp.in/login/login',
        codeOwner: 'HEMANTBHAI',
        agencyCode: '3801000669',
        notes: 'OTP login; 3801000669 - CODE',
      },
    ],
  },
  {
    providerCode: 'CORPORATE_EMAIL',
    name: 'Corporate Email Portals (Gmail & Outlook)',
    integrationMode: 'MANUAL',
    portalUrl: 'https://mail.google.com/mail/',
    supportedCategories: ['OPERATIONS'],
    submissionInstructions:
      'Authorized Ivy Capital & Soleos Energy email accounts for insurer correspondence, policy PDFs, and underwriting approvals.',
    credentials: [
      {
        label: 'Gmail — ivycapital7@gmail.com',
        username: 'ivycapital7@gmail.com',
        secret: '611513@Mj',
        portalUrl: 'https://mail.google.com/mail/',
      },
      {
        label: 'Gmail — info@ivycapitals.com',
        username: 'info@ivycapitals.com',
        secret: 'Soleos@8520',
        portalUrl: 'https://mail.google.com/mail/',
      },
      {
        label: 'Gmail — dhaval.jiyani@ivycapitals.com',
        username: 'dhaval.jiyani@ivycapitals.com',
        secret: 'newyearresolution',
        portalUrl: 'https://mail.google.com/mail/',
        codeOwner: 'DHAVALBHAI',
      },
      {
        label: 'Gmail — 63.hiral@gmail.com',
        username: '63.hiral@gmail.com',
        secret: 'Soleos@8520',
        portalUrl: 'https://mail.google.com/mail/',
        codeOwner: 'HIRALBEN',
      },
      {
        label: 'Outlook M365 — mayursinh@soleosenergy.com',
        username: 'mayursinh@soleosenergy.com',
        secret: 'Y$142476149627af',
        secondarySecret: '611513@Mj',
        portalUrl: 'https://outlook.cloud.microsoft/mail/sentitems',
      },
    ],
  },
];

function maskUsername(username: string): string {
  if (username.includes('@')) {
    const [local, domain] = username.split('@');
    const prefix = local.length > 2 ? local.slice(0, 2) : local.slice(0, 1);
    return `${prefix}***@${domain}`;
  }
  return username.length > 4 ? `${username.slice(0, 2)}***${username.slice(-2)}` : '****';
}

export async function syncProvidersMatrix(prisma: PrismaClient, organizationId: string) {
  const key = process.env.ENCRYPTION_MASTER_KEY_V1;
  const keyVersion = process.env.ENCRYPTION_ACTIVE_KEY_VERSION || 'v1';
  if (!key || !/^[0-9a-fA-F]{64}$/.test(key.trim())) {
    throw new Error('ENCRYPTION_MASTER_KEY_V1 is not configured in environment');
  }

  let providersUpserted = 0;
  let credentialsSynced = 0;

  for (const p of PROVIDERS_MATRIX) {
    const provider = await prisma.insuranceProvider.upsert({
      where: { providerCode: p.providerCode },
      create: {
        organizationId,
        providerCode: p.providerCode,
        name: p.name,
        integrationMode: p.integrationMode,
        portalUrl: p.portalUrl,
        contactEmail: p.contactEmail || null,
        supportedCategories: p.supportedCategories,
        submissionInstructions: p.submissionInstructions,
        healthStatus: 'MANUAL_READY',
        isActive: true,
      },
      update: {
        name: p.name,
        integrationMode: p.integrationMode,
        portalUrl: p.portalUrl,
        contactEmail: p.contactEmail || undefined,
        supportedCategories: p.supportedCategories,
        submissionInstructions: p.submissionInstructions,
        isActive: true,
      },
    });
    providersUpserted++;

    const existingCreds = await prisma.providerCredential.findMany({
      where: { providerId: provider.id, status: 'ACTIVE' },
      select: { id: true, label: true },
    });
    const byLabel = new Map(existingCreds.map((c) => [c.label, c.id]));

    for (const cred of p.credentials) {
      const encrypted = encryptSensitiveValue(
        JSON.stringify({
          username: cred.username,
          secret: cred.secret,
          portalUrl: cred.portalUrl || p.portalUrl,
          codeOwner: cred.codeOwner || null,
          agencyCode: cred.agencyCode || null,
          secondarySecret: cred.secondarySecret || null,
          notes: cred.notes || null,
        }),
        key.trim(),
        keyVersion,
      );

      const existingId = byLabel.get(cred.label);
      if (existingId) {
        await prisma.providerCredential.update({
          where: { id: existingId },
          data: {
            usernameMasked: maskUsername(cred.username),
            secretEncrypted: encrypted as any,
            keyVersion: encrypted.keyVersion,
            lastRotatedAt: new Date(),
          },
        });
      } else {
        await prisma.providerCredential.create({
          data: {
            providerId: provider.id,
            label: cred.label,
            usernameMasked: maskUsername(cred.username),
            secretEncrypted: encrypted as any,
            keyVersion: encrypted.keyVersion,
            status: 'ACTIVE',
          },
        });
      }
      credentialsSynced++;
    }
  }

  return { providersUpserted, credentialsSynced };
}

async function main() {
  const prisma = new PrismaClient();
  try {
    const org = await prisma.organization.findFirst();
    if (!org) throw new Error('No organization found in database. Run base seed first.');
    const res = await syncProvidersMatrix(prisma, org.id);
    console.log(
      `Synced ${res.providersUpserted} providers and ${res.credentialsSynced} encrypted credentials for ${org.name}.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1]?.includes('seed-providers-matrix')) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
