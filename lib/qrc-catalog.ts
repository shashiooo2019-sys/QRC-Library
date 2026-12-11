export type QrcFileType = 'pdf' | 'png';

export interface QrcFileNode {
  kind: 'file';
  /** Stable unique identifier: exact filename in the single flat QRC Library folder */
  id: string;
  /** Exact filename including double spaces, parentheses, and .pdf.pdf suffixes */
  name: string;
  /** Always empty — all files live in one single flat folder */
  folderPath: string[];
  /** Display folder label */
  folderDisplayPath: string;
  /** Full path string inside QRC Library */
  fullPath: string;
  /** Category tags derived from the original QRC directory structure */
  tags: string[];
  /** Expected file size in bytes */
  expectedBytes: number;
  fileType: QrcFileType;
  mimeType: string;
}

export interface QrcFolderNode {
  kind: 'folder';
  /** Stable folder identifier ("" for root QRC Library) */
  id: string;
  name: string;
  parentPath: string[];
  pathSegments: string[];
  folders: QrcFolderNode[];
  files: QrcFileNode[];
}

export const ALL_QRC_TAGS = [
  'ACA',
  'API',
  'Baggage Handling and Charges',
  'Batteries',
  'Boarding and Announcements',
  'Disruption Handling',
  'Lost and Found',
  'WorldTracer',
  'WorldTracer Tablet',
  'OverSales',
  'PSA App and Upgrades',
  'RBC',
  'System Outage',
  'Unruly Pax and Difficult Pax',
  'QRC',
] as const;

export type QrcTag = (typeof ALL_QRC_TAGS)[number];

interface RawFileEntry {
  name: string;
  bytes: number;
  tags: QrcTag[];
}

const RAW_FLAT_QRC_FILES: RawFileEntry[] = [
  // ACA
  {
    name: 'PDF QRC_ACA_Incident Handling_V2.pdf',
    bytes: 162042,
    tags: ['ACA'],
  },
  {
    name: 'QRC LHG ACA_Regulatory_V5 AUG24.pdf',
    bytes: 616546,
    tags: ['ACA'],
  },
  {
    name: 'QRC_ACA_BAG ACCEPTANCE_JUL26.pdf',
    bytes: 451078,
    tags: ['ACA'],
  },
  {
    name: 'QRC_ACA_Boarding.pdf',
    bytes: 350450,
    tags: ['ACA'],
  },
  {
    name: 'QRC_ACA_Location Setup_JUN26.pdf',
    bytes: 307793,
    tags: ['ACA'],
  },
  {
    name: 'QRC_ACA_Pax_Accept_JUL26.pdf',
    bytes: 284331,
    tags: ['ACA'],
  },
  {
    name: 'QRC_ACA_Payment_JUN26.pdf',
    bytes: 440917,
    tags: ['ACA'],
  },
  {
    name: 'qrc_lhg-aca-_disruptionhandling.pdf.pdf',
    bytes: 333641,
    tags: ['ACA'],
  },

  // API
  {
    name: 'QRC LHG General API.pdf',
    bytes: 209697,
    tags: ['API'],
  },

  // Baggage Handling and Charges
  {
    name: 'PDF QRC LHG Resolve Unpaid Chargeable Items SEP24.pdf',
    bytes: 401055,
    tags: ['Baggage Handling and Charges'],
  },
  {
    name: 'QRC LHG Baggage Acceptance SEP26.pdf',
    bytes: 468657,
    tags: ['Baggage Handling and Charges'],
  },
  {
    name: 'QRC LHG EBT activation.pdf',
    bytes: 164040,
    tags: ['Baggage Handling and Charges'],
  },
  {
    name: 'QRC_GBAG_October_2026.pdf',
    bytes: 581057,
    tags: ['Baggage Handling and Charges'],
  },

  // Batteries
  {
    name: 'QRC-Electric_mobility_aids_JAN2027.pdf',
    bytes: 765106,
    tags: ['Batteries'],
  },
  {
    name: 'QRC-LHG_WCLB_Restriction_Jan2027.pdf',
    bytes: 938049,
    tags: ['Batteries'],
  },
  {
    name: 'QRC-Overview_of_Electronic_Devices_and_Batteries_JAN2027.pdf',
    bytes: 508470,
    tags: ['Batteries'],
  },

  // Boarding and Announcements
  {
    name: 'QRC Boarding by Groups IC_APR25.pdf',
    bytes: 247365,
    tags: ['Boarding and Announcements'],
  },
  {
    name: 'QRC Importance of Gate Announcements_JUL25.pdf',
    bytes: 190920,
    tags: ['Boarding and Announcements'],
  },

  // Disruption Handling
  {
    name: 'QRC LHG - Disruption Handling JUL24 - Altea (1).pdf',
    bytes: 110431,
    tags: ['Disruption Handling'],
  },

  // Lost and Found -> WorldTracer
  {
    name: 'EN_QRC_LL_BDO_V1_1.pdf',
    bytes: 111857,
    tags: ['Lost and Found', 'WorldTracer'],
  },
  {
    name: 'QRC1_LL_Self Services.pdf',
    bytes: 106675,
    tags: ['Lost and Found', 'WorldTracer'],
  },
  {
    name: 'QRC2_LL_File Handling.pdf',
    bytes: 80613,
    tags: ['Lost and Found', 'WorldTracer'],
  },
  {
    name: 'QRC4_LL_Rush.pdf',
    bytes: 107674,
    tags: ['Lost and Found', 'WorldTracer'],
  },
  {
    name: 'QRC5_LL_Matching.pdf',
    bytes: 70837,
    tags: ['Lost and Found', 'WorldTracer'],
  },
  {
    name: 'QRC6_LL_Action Files.pdf',
    bytes: 79942,
    tags: ['Lost and Found', 'WorldTracer'],
  },
  {
    name: 'QRC7_LL_Customer Notifications.pdf',
    bytes: 131053,
    tags: ['Lost and Found', 'WorldTracer'],
  },
  {
    name: 'QRC8_LL_Support Services.pdf',
    bytes: 83764,
    tags: ['Lost and Found', 'WorldTracer'],
  },

  // Lost and Found -> WorldTracer Tablet
  {
    name: 'PDF QRC_WTT_BDO JUN.pdf',
    bytes: 188861,
    tags: ['Lost and Found', 'WorldTracer Tablet'],
  },
  {
    name: 'QRC_WTT_FWDRUSH JUN24.pdf',
    bytes: 249871,
    tags: ['Lost and Found', 'WorldTracer Tablet'],
  },

  // OverSales
  {
    name: 'PDF  QRC LHG Register possible VDB Customer MAR24.pdf',
    bytes: 176347,
    tags: ['OverSales'],
  },
  {
    name: 'PDF QRC LHG Monetary Compensation - Refund to Credit Card MAY24.pdf',
    bytes: 99520,
    tags: ['OverSales'],
  },
  {
    name: 'PDF QRC Monetary Compensation - Involuntary Denied Boarding (IDB)_JUL25 (1).pdf',
    bytes: 99706,
    tags: ['OverSales'],
  },
  {
    name: 'PDF QRC Monetary Compensation - Involuntary Denied Boarding (IDB)_JUL25.pdf',
    bytes: 99706,
    tags: ['OverSales'],
  },
  {
    name: 'PDF QRC Monetary Compensation - Involuntary Downgrade (IDG).pdf',
    bytes: 210966,
    tags: ['OverSales'],
  },
  {
    name: 'QRC LHG Denied Boarding and Rebooking at Check-In.pdf',
    bytes: 527134,
    tags: ['OverSales'],
  },
  {
    name: 'QRC LHG Set Flight to VDB required.2023-07-18.pdf',
    bytes: 402921,
    tags: ['OverSales'],
  },

  // PSA App and Upgrades
  {
    name: 'PDF QRC LHG _PSA_Incident_Handling.pdf',
    bytes: 89735,
    tags: ['PSA App and Upgrades'],
  },
  {
    name: 'PDF QRC_PSA_Sale_of_Upgrade JUL24.pdf',
    bytes: 408337,
    tags: ['PSA App and Upgrades'],
  },
  {
    name: 'PDF QRC_PSA_Setup JUL24.pdf',
    bytes: 221740,
    tags: ['PSA App and Upgrades'],
  },
  {
    name: 'QRC LHG_Automated Airport Upgrade 2025-09-02.pdf',
    bytes: 640630,
    tags: ['PSA App and Upgrades'],
  },

  // RBC
  {
    name: 'QRC INAD_OFFLOAD_LHG_V4_4_JUL24.pdf',
    bytes: 179427,
    tags: ['RBC'],
  },
  {
    name: 'QRC OFFLOAD_REP_VIA_TLX_LHG_V2_2_JUN24.pdf',
    bytes: 195817,
    tags: ['RBC'],
  },
  {
    name: 'QRC RBC Virtual Network Operator AOGS FEB24.pdf',
    bytes: 217339,
    tags: ['RBC'],
  },
  {
    name: 'QRC SK BONA ELEMENT LHG V1_MAR24.pdf',
    bytes: 471932,
    tags: ['RBC'],
  },

  // System Outage
  {
    name: 'QRC LHG System Outage_Pax and bag acceptance APR2026.pdf',
    bytes: 382795,
    tags: ['System Outage'],
  },
  {
    name: 'QRC system outage (1).pdf',
    bytes: 259456,
    tags: ['System Outage'],
  },
  {
    name: 'QRC system outage (2).pdf',
    bytes: 259456,
    tags: ['System Outage'],
  },
  {
    name: 'QRC system outage.pdf',
    bytes: 259456,
    tags: ['System Outage'],
  },
  {
    name: 'QRC_LHG System Outage Gate before boarding_APR2026.pdf',
    bytes: 361426,
    tags: ['System Outage'],
  },
  {
    name: 'QRC_LHG System Outage Gate during boarding_APR26.pdf',
    bytes: 322268,
    tags: ['System Outage'],
  },

  // Unruly Pax and Difficult Pax
  {
    name: 'Positive Wording Response Excellence May 2026.pdf',
    bytes: 715695,
    tags: ['Unruly Pax and Difficult Pax'],
  },
  {
    name: 'QRC LH VL_Unruly handling_Feb2025.pdf',
    bytes: 562488,
    tags: ['Unruly Pax and Difficult Pax'],
  },

  // QRC root
  {
    name: 'ICAO Alphabets.png',
    bytes: 1965329,
    tags: ['QRC'],
  },
];

export const ALL_QRC_FILES: QrcFileNode[] = [...RAW_FLAT_QRC_FILES]
  .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
  .map((f) => {
    const isPng = f.name.toLowerCase().endsWith('.png');
    const fileType: QrcFileType = isPng ? 'png' : 'pdf';
    const mimeType = isPng ? 'image/png' : 'application/pdf';
    return {
      kind: 'file',
      id: f.name,
      name: f.name,
      folderPath: [],
      folderDisplayPath: 'QRC Library',
      fullPath: `QRC Library/${f.name}`,
      tags: [...f.tags],
      expectedBytes: f.bytes,
      fileType,
      mimeType,
    };
  });

export const QRC_TAG_COUNTS: Record<string, number> = Object.fromEntries(
  ALL_QRC_TAGS.map((tag) => [
    tag,
    ALL_QRC_FILES.filter((file) => file.tags.includes(tag)).length,
  ])
);

export const QRC_ROOT: QrcFolderNode = {
  kind: 'folder',
  id: '',
  name: 'QRC Library',
  parentPath: [],
  pathSegments: [],
  folders: [],
  files: ALL_QRC_FILES,
};

export const ALL_QRC_FOLDERS: QrcFolderNode[] = [QRC_ROOT];
export const TOTAL_QRC_FILE_COUNT = ALL_QRC_FILES.length;

export const FILE_BY_ID: Record<string, QrcFileNode> = Object.fromEntries(
  ALL_QRC_FILES.map((file) => [file.id, file])
);

export const FOLDER_BY_ID: Record<string, QrcFolderNode> = {
  '': QRC_ROOT,
};

/**
 * Resolves either a flat filename ID or a legacy nested path ID (e.g. "ACA/QRC_ACA_Boarding.pdf")
 * to its catalog node, ignoring any folder prefix.
 */
export function resolveCatalogFileById(id: string): QrcFileNode | undefined {
  if (!id) return undefined;
  if (FILE_BY_ID[id]) return FILE_BY_ID[id];
  const baseName = id.split('/').pop();
  return baseName ? FILE_BY_ID[baseName] : undefined;
}

export function getFolderFilesRecursive(folder: QrcFolderNode): QrcFileNode[] {
  return [...folder.files];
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
