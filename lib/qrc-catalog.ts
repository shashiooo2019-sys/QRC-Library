export type QrcFileType = 'pdf' | 'png';

export interface QrcFileNode {
  kind: 'file';
  /** Stable unique identifier: full path beneath QRC/, e.g. "ACA/QRC_ACA_Boarding.pdf" */
  id: string;
  /** Exact filename including double spaces, parentheses, and .pdf.pdf suffixes */
  name: string;
  /** Folder segments from QRC root, e.g. ["Lost and Found", "WorldTracer"] or [] for root */
  folderPath: string[];
  /** Display folder path string, e.g. "QRC / Lost and Found / WorldTracer" */
  folderDisplayPath: string;
  /** Full path string including QRC root */
  fullPath: string;
  /** Expected file size in bytes */
  expectedBytes: number;
  fileType: QrcFileType;
  mimeType: string;
}

export interface QrcFolderNode {
  kind: 'folder';
  /** Stable folder identifier: path beneath QRC/, or "" for root QRC/ */
  id: string;
  name: string;
  /** Parent folder path segments (empty for top-level folders inside QRC/) */
  parentPath: string[];
  /** Path segments of this folder beneath QRC/ */
  pathSegments: string[];
  folders: QrcFolderNode[];
  files: QrcFileNode[];
}

interface RawFileEntry {
  name: string;
  bytes: number;
}

interface RawFolderEntry {
  name: string;
  folders?: RawFolderEntry[];
  files?: RawFileEntry[];
}

const RAW_QRC_TREE: RawFolderEntry = {
  name: 'QRC',
  folders: [
    {
      name: 'ACA',
      files: [
        { name: 'PDF QRC_ACA_Incident Handling_V2.pdf', bytes: 162042 },
        { name: 'QRC LHG ACA_Regulatory_V5 AUG24.pdf', bytes: 616546 },
        { name: 'QRC_ACA_BAG ACCEPTANCE_JUL26.pdf', bytes: 451078 },
        { name: 'QRC_ACA_Boarding.pdf', bytes: 350450 },
        { name: 'QRC_ACA_Location Setup_JUN26.pdf', bytes: 307793 },
        { name: 'QRC_ACA_Pax_Accept_JUL26.pdf', bytes: 284331 },
        { name: 'QRC_ACA_Payment_JUN26.pdf', bytes: 440917 },
        { name: 'qrc_lhg-aca-_disruptionhandling.pdf.pdf', bytes: 333641 },
      ],
    },
    {
      name: 'API',
      files: [{ name: 'QRC LHG General API.pdf', bytes: 209697 }],
    },
    {
      name: 'Baggage Handling and Charges',
      files: [
        {
          name: 'PDF QRC LHG Resolve Unpaid Chargeable Items SEP24.pdf',
          bytes: 401055,
        },
        { name: 'QRC LHG Baggage Acceptance SEP26.pdf', bytes: 468657 },
        { name: 'QRC LHG EBT activation.pdf', bytes: 164040 },
        { name: 'QRC_GBAG_October_2026.pdf', bytes: 581057 },
      ],
    },
    {
      name: 'Batteries',
      files: [
        { name: 'QRC-Electric_mobility_aids_JAN2027.pdf', bytes: 765106 },
        { name: 'QRC-LHG_WCLB_Restriction_Jan2027.pdf', bytes: 938049 },
        {
          name: 'QRC-Overview_of_Electronic_Devices_and_Batteries_JAN2027.pdf',
          bytes: 508470,
        },
      ],
    },
    {
      name: 'Boarding and Announcements',
      files: [
        { name: 'QRC Boarding by Groups IC_APR25.pdf', bytes: 247365 },
        {
          name: 'QRC Importance of Gate Announcements_JUL25.pdf',
          bytes: 190920,
        },
      ],
    },
    {
      name: 'Disruption Handling',
      files: [
        {
          name: 'QRC LHG - Disruption Handling JUL24 - Altea (1).pdf',
          bytes: 110431,
        },
      ],
    },
    {
      name: 'Lost and Found',
      folders: [
        {
          name: 'WorldTracer',
          files: [
            { name: 'EN_QRC_LL_BDO_V1_1.pdf', bytes: 111857 },
            { name: 'QRC1_LL_Self Services.pdf', bytes: 106675 },
            { name: 'QRC2_LL_File Handling.pdf', bytes: 80613 },
            { name: 'QRC4_LL_Rush.pdf', bytes: 107674 },
            { name: 'QRC5_LL_Matching.pdf', bytes: 70837 },
            { name: 'QRC6_LL_Action Files.pdf', bytes: 79942 },
            { name: 'QRC7_LL_Customer Notifications.pdf', bytes: 131053 },
            { name: 'QRC8_LL_Support Services.pdf', bytes: 83764 },
          ],
        },
        {
          name: 'WorldTracer Tablet',
          files: [
            { name: 'PDF QRC_WTT_BDO JUN.pdf', bytes: 188861 },
            { name: 'QRC_WTT_FWDRUSH JUN24.pdf', bytes: 249871 },
          ],
        },
      ],
    },
    {
      name: 'OverSales',
      files: [
        {
          name: 'PDF  QRC LHG Register possible VDB Customer MAR24.pdf',
          bytes: 176347,
        },
        {
          name: 'PDF QRC LHG Monetary Compensation - Refund to Credit Card MAY24.pdf',
          bytes: 99520,
        },
        {
          name: 'PDF QRC Monetary Compensation - Involuntary Denied Boarding (IDB)_JUL25 (1).pdf',
          bytes: 99706,
        },
        {
          name: 'PDF QRC Monetary Compensation - Involuntary Denied Boarding (IDB)_JUL25.pdf',
          bytes: 99706,
        },
        {
          name: 'PDF QRC Monetary Compensation - Involuntary Downgrade (IDG).pdf',
          bytes: 210966,
        },
        {
          name: 'QRC LHG Denied Boarding and Rebooking at Check-In.pdf',
          bytes: 527134,
        },
        {
          name: 'QRC LHG Set Flight to VDB required.2023-07-18.pdf',
          bytes: 402921,
        },
      ],
    },
    {
      name: 'PSA App and Upgrades',
      files: [
        { name: 'PDF QRC LHG _PSA_Incident_Handling.pdf', bytes: 89735 },
        { name: 'PDF QRC_PSA_Sale_of_Upgrade JUL24.pdf', bytes: 408337 },
        { name: 'PDF QRC_PSA_Setup JUL24.pdf', bytes: 221740 },
        {
          name: 'QRC LHG_Automated Airport Upgrade 2025-09-02.pdf',
          bytes: 640630,
        },
      ],
    },
    {
      name: 'RBC',
      files: [
        { name: 'QRC INAD_OFFLOAD_LHG_V4_4_JUL24.pdf', bytes: 179427 },
        { name: 'QRC OFFLOAD_REP_VIA_TLX_LHG_V2_2_JUN24.pdf', bytes: 195817 },
        {
          name: 'QRC RBC Virtual Network Operator AOGS FEB24.pdf',
          bytes: 217339,
        },
        { name: 'QRC SK BONA ELEMENT LHG V1_MAR24.pdf', bytes: 471932 },
      ],
    },
    {
      name: 'System Outage',
      files: [
        {
          name: 'QRC LHG System Outage_Pax and bag acceptance APR2026.pdf',
          bytes: 382795,
        },
        { name: 'QRC system outage (1).pdf', bytes: 259456 },
        { name: 'QRC system outage (2).pdf', bytes: 259456 },
        { name: 'QRC system outage.pdf', bytes: 259456 },
        {
          name: 'QRC_LHG System Outage Gate before boarding_APR2026.pdf',
          bytes: 361426,
        },
        {
          name: 'QRC_LHG System Outage Gate during boarding_APR26.pdf',
          bytes: 322268,
        },
      ],
    },
    {
      name: 'Unruly Pax and Difficult Pax',
      files: [
        {
          name: 'Positive Wording Response Excellence May 2026.pdf',
          bytes: 715695,
        },
        { name: 'QRC LH VL_Unruly handling_Feb2025.pdf', bytes: 562488 },
      ],
    },
  ],
  files: [{ name: 'ICAO Alphabets.png', bytes: 1965329 }],
};

function buildFolderNode(
  raw: RawFolderEntry,
  pathSegments: string[]
): QrcFolderNode {
  const id = pathSegments.join('/');
  const parentPath = pathSegments.slice(0, -1);

  const folders = (raw.folders ?? []).map((child) =>
    buildFolderNode(child, [...pathSegments, child.name])
  );

  const files: QrcFileNode[] = (raw.files ?? []).map((f) => {
    const isPng = f.name.toLowerCase().endsWith('.png');
    const fileType: QrcFileType = isPng ? 'png' : 'pdf';
    const mimeType = isPng ? 'image/png' : 'application/pdf';
    const fileId =
      pathSegments.length > 0 ? `${pathSegments.join('/')}/${f.name}` : f.name;
    const folderDisplayPath =
      pathSegments.length > 0 ? `QRC / ${pathSegments.join(' / ')}` : 'QRC';
    const fullPath = `QRC/${fileId}`;

    return {
      kind: 'file',
      id: fileId,
      name: f.name,
      folderPath: pathSegments,
      folderDisplayPath,
      fullPath,
      expectedBytes: f.bytes,
      fileType,
      mimeType,
    };
  });

  return {
    kind: 'folder',
    id,
    name: raw.name,
    parentPath,
    pathSegments,
    folders,
    files,
  };
}

export const QRC_ROOT: QrcFolderNode = buildFolderNode(RAW_QRC_TREE, []);

function collectAllFiles(folder: QrcFolderNode): QrcFileNode[] {
  const result: QrcFileNode[] = [...folder.files];
  for (const sub of folder.folders) {
    result.push(...collectAllFiles(sub));
  }
  return result;
}

function collectAllFolders(folder: QrcFolderNode): QrcFolderNode[] {
  const result: QrcFolderNode[] = [folder];
  for (const sub of folder.folders) {
    result.push(...collectAllFolders(sub));
  }
  return result;
}

export const ALL_QRC_FILES: QrcFileNode[] = collectAllFiles(QRC_ROOT);
export const ALL_QRC_FOLDERS: QrcFolderNode[] = collectAllFolders(QRC_ROOT);
export const TOTAL_QRC_FILE_COUNT = ALL_QRC_FILES.length;

export const FILE_BY_ID: Record<string, QrcFileNode> = Object.fromEntries(
  ALL_QRC_FILES.map((file) => [file.id, file])
);

export const FOLDER_BY_ID: Record<string, QrcFolderNode> = Object.fromEntries(
  ALL_QRC_FOLDERS.map((folder) => [folder.id, folder])
);

export function getFolderFilesRecursive(folder: QrcFolderNode): QrcFileNode[] {
  return collectAllFiles(folder);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB`;
}

export function formatExactBytes(bytes: number): string {
  return `${bytes.toLocaleString('en-US')} bytes`;
}

export const QUICK_SEARCH_TERMS = [
  'WCLB',
  'Outage',
  'IDB',
  'BDO',
  'VDB',
  'ICAO',
] as const;
