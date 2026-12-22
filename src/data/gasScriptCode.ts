export const GOOGLE_APPS_SCRIPT_MANIFEST = `{
  "timeZone": "Asia/Bangkok",
  "dependencies": {},
  "exceptionLogging": "STACKDRIVER",
  "runtimeVersion": "V8",
  "oauthScopes": [
    "https://www.googleapis.com/auth/spreadsheets",
    "https://www.googleapis.com/auth/drive"
  ],
  "webapp": {
    "executeAs": "USER_DEPLOYING",
    "access": "ANYONE_ANONYMOUS"
  }
}`;

export const GOOGLE_APPS_SCRIPT_CODE = `// กดปุ่ม "เรียกใช้ (Run)" ที่ฟังก์ชันนี้ 1 ครั้ง เพื่อกดอนุญาตสิทธิ์ Google Drive (รองรับแบบ Standalone ไม่ต้องผูกกับ Google Sheet)
function authorizeDrive() {
  const rootName = DriveApp.getRootFolder().getName();
  let mode = "Standalone (Drive Ready)";
  try {
    const activeSs = SpreadsheetApp.getActiveSpreadsheet();
    if (activeSs) mode = "Bound Sheet: " + activeSs.getName();
  } catch (e) {}
  Logger.log("Permission granted! Drive Root: " + rootName + " | " + mode);
  return { driveRoot: rootName, mode: mode };
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return response({ status: "ok", message: "GAS Backend is active" });
    }
    const payload = JSON.parse(e.postData.contents);
    const action = payload.action;
    
    if (action === "ping") {
      return response({ status: "ok", message: "GAS connection successful" });
    }

    // Helper: find or create a subfolder inside a Drive parent folder
    const getOrCreateSubFolder = (parent, name) => {
      const clean = String(name || "")
        .trim()
        .replace(/[\\\\/:*?"<>|\\r\\n]+/g, " ")
        .replace(/\\s+/g, " ")
        .trim();
      const targetName = clean || "อื่นๆ";
      const iter = parent.getFoldersByName(targetName);
      return iter.hasNext() ? iter.next() : parent.createFolder(targetName);
    };

    // Google Drive Folder Connection Test
    if (action === "testDriveFolder") {
      const folderId = String(payload.folderId || "").trim();
      if (!folderId) {
        return response({ error: "Missing folderId" }, 400);
      }
      try {
        const folder = DriveApp.getFolderById(folderId);
        return response({
          success: true,
          folderId: folder.getId(),
          folderName: folder.getName(),
          folderUrl: folder.getUrl()
        });
      } catch (folderErr) {
        return response({
          error: "ไม่สามารถเข้าถึงโฟลเดอร์ Google Drive ได้ กรุณาตรวจสอบ Folder ID หรือสิทธิ์เข้าถึงของบัญชี Google (" + folderErr.toString() + ")"
        }, 400);
      }
    }

    // Fast Public Parcel Tracking Lookup (v7) — searches matching rows INSIDE Google Sheets via TextFinder
    // Avoids downloading 8,000+ rows over the network on every customer lookup
    if (action === "trackOrder") {
      const rawOrder = String(payload.orderNumber || "").trim();
      const cleanOrder = rawOrder.replace(/^#+/, "").trim();
      const normKey = cleanOrder.toUpperCase().replace(/\\s+/g, "");
      if (!normKey || normKey.length < 3) {
        return response({ success: false, error: "Invalid orderNumber" }, 400);
      }

      const targets = payload.targets || {};
      const mainSid = String(targets.mainSpreadsheetId || payload.spreadsheetId || "").trim();
      const salesSid = String(targets.salesSpreadsheetId || mainSid).trim();
      const onlineOpsSid = String(targets.onlineOpsSpreadsheetId || mainSid).trim();
      const onlineSid = String(targets.onlineSpreadsheetId || "").trim();

      let scriptCache = null;
      try {
        scriptCache = CacheService.getScriptCache();
      } catch (ce) {}

      const readCachedSmallTable = (sid, sheetName, ttlSec) => {
        if (!sid || !sheetName) return [];
        const cacheKey = "trk_" + sid.slice(0, 12) + "_" + sheetName.slice(0, 20);
        if (scriptCache) {
          try {
            const hit = scriptCache.get(cacheKey);
            if (hit) return JSON.parse(hit);
          } catch (e) {}
        }
        try {
          const ssObj = SpreadsheetApp.openById(sid);
          const sh = ssObj.getSheetByName(sheetName);
          if (!sh || sh.getLastRow() < 1) return [];
          const vals = sh.getDataRange().getValues();
          if (scriptCache && vals.length <= 400) {
            try {
              const serialized = JSON.stringify(vals);
              if (serialized.length < 95000) {
                scriptCache.put(cacheKey, serialized, ttlSec || 600);
              }
            } catch (e) {}
          }
          return vals;
        } catch (e) {
          return [];
        }
      };

      const findRowsInTab = (ssObj, sheetName, keyCol1Based, includeContinuationRows) => {
        try {
          const sh = ssObj.getSheetByName(sheetName);
          if (!sh) return null;
          const lastRow = sh.getLastRow();
          const lastCol = sh.getLastColumn();
          if (lastRow < 1 || lastCol < 1) return { headers: [], rows: [] };
          const headers = sh.getRange(1, 1, 1, lastCol).getValues()[0];
          if (lastRow < 2) return { headers: headers, rows: [] };

          const searchCol = keyCol1Based || 1;
          const colRange = sh.getRange(2, searchCol, lastRow - 1, 1);
          let matches = colRange
            .createTextFinder(cleanOrder)
            .matchCase(false)
            .matchEntireCell(true)
            .findAll();
          if (!matches || matches.length === 0) {
            matches = colRange
              .createTextFinder(cleanOrder)
              .matchCase(false)
              .findAll();
          }
          if (!matches || matches.length === 0) {
            return { headers: headers, rows: [] };
          }

          const seenRows = {};
          const matchedRows = [];
          for (let m = 0; m < matches.length && matchedRows.length < 20; m++) {
            const rIdx = matches[m].getRow();
            if (seenRows[rIdx]) continue;
            const rowVals = sh.getRange(rIdx, 1, 1, lastCol).getValues()[0];
            const cellNorm = String(rowVals[searchCol - 1] || "")
              .replace(/^'+/, "")
              .replace(/^#+/, "")
              .trim()
              .toUpperCase()
              .replace(/\\s+/g, "");
            if (cellNorm !== normKey) continue;
            seenRows[rIdx] = true;
            matchedRows.push(rowVals);

            // For multi-item Orders rows where continuation rows leave OrderNumber column blank
            if (includeContinuationRows && rIdx < lastRow) {
              const lookahead = Math.min(20, lastRow - rIdx);
              const nextBlock = sh.getRange(rIdx + 1, 1, lookahead, lastCol).getValues();
              for (let k = 0; k < nextBlock.length; k++) {
                const nextOrd = String(nextBlock[k][searchCol - 1] || "").replace(/^'+/, "").trim();
                if (nextOrd) break;
                const contRowIdx = rIdx + 1 + k;
                if (!seenRows[contRowIdx]) {
                  seenRows[contRowIdx] = true;
                  matchedRows.push(nextBlock[k]);
                }
              }
            }
          }
          return { headers: headers, rows: matchedRows };
        } catch (err) {
          return null;
        }
      };

      const openedBooks = {};
      const openBook = (sid) => {
        if (!sid) return null;
        if (openedBooks[sid]) return openedBooks[sid];
        try {
          openedBooks[sid] = SpreadsheetApp.openById(sid);
          return openedBooks[sid];
        } catch (e) {
          return null;
        }
      };

      const opsBook = openBook(onlineOpsSid);
      const onlineBook = openBook(onlineSid);

      const onlinePlanHit = opsBook ? findRowsInTab(opsBook, "OnlineDeliveryPlan", 2, false) : null;
      const salesPlanHit = opsBook ? findRowsInTab(opsBook, "SalesDeliveryPlan", 2, false) : null;
      const planHit =
        onlinePlanHit && onlinePlanHit.rows.length > 0
          ? onlinePlanHit
          : salesPlanHit && salesPlanHit.rows.length > 0
          ? salesPlanHit
          : onlinePlanHit || salesPlanHit;
      const podHit = opsBook ? findRowsInTab(opsBook, "OnlineDeliveryPOD", 3, false) : null;
      const completedHit = onlineBook ? findRowsInTab(onlineBook, "Completed_Jobs", 1, false) : null;
      const activeHit = onlineBook ? findRowsInTab(onlineBook, "Jobs", 1, false) : null;

      const onlineFoundCount =
        (planHit ? planHit.rows.length : 0) +
        (podHit ? podHit.rows.length : 0) +
        (completedHit ? completedHit.rows.length : 0) +
        (activeHit ? activeHit.rows.length : 0);

      // Only open sales/main Orders tabs when needed (saves 2-3s on marketplace orders already found above)
      const looksLikeSalesOrder = /^(ORD|PO|SO|MC|SM|PRE|SL)/i.test(normKey);
      let ordersHit = null;
      if (onlineFoundCount === 0 || looksLikeSalesOrder) {
        const salesBook = openBook(salesSid);
        const mainBook = salesSid === mainSid ? salesBook : openBook(mainSid);
        const orderTabs = ["รายการออเดอร์ (Orders)", "Orders", "รายการออเดอร์", "ออเดอร์"];
        const orderBooks = salesBook && salesSid !== mainSid ? [salesBook, mainBook] : [salesBook || mainBook];
        for (let b = 0; b < orderBooks.length && (!ordersHit || ordersHit.rows.length === 0); b++) {
          const bk = orderBooks[b];
          if (!bk) continue;
          for (let t = 0; t < orderTabs.length; t++) {
            const hit = findRowsInTab(bk, orderTabs[t], 1, true);
            if (hit) {
              ordersHit = hit;
              if (hit.rows.length > 0) break;
            }
          }
        }
      }

      const totalFound = onlineFoundCount + (ordersHit ? ordersHit.rows.length : 0);

      return response({
        success: true,
        fastTrack: true,
        totalFound: totalFound,
        planRows: planHit && planHit.rows.length > 0 ? [planHit.headers].concat(planHit.rows) : [],
        podRows: podHit && podHit.rows.length > 0 ? [podHit.headers].concat(podHit.rows) : [],
        completedJobsRows: completedHit && completedHit.rows.length > 0 ? [completedHit.headers].concat(completedHit.rows) : [],
        activeJobsRows: activeHit && activeHit.rows.length > 0 ? [activeHit.headers].concat(activeHit.rows) : [],
        ordersRows: ordersHit && ordersHit.rows.length > 0 ? [ordersHit.headers].concat(ordersHit.rows) : [],
        driversRows: [],
        productsRows: []
      });
    }

    // Resolve AppSheet Relative Photo Paths (Single or Batch) with ScriptCache (6h) + Single-Pass Folder Scan
    if (action === "resolveDrivePhotosByPath" || action === "batchResolveDrivePhotos") {
      const rootFolderId = String(payload.rootFolderId || "1SQdt2sYvVfwzFqlu8j-fGJ87t2YlXv_m").trim();
      const includeDataUrl = payload.includeDataUrl === true;
      const forceRefresh = payload.forceRefresh === true;

      if (!rootFolderId) {
        return response({ error: "Missing rootFolderId" }, 400);
      }

      let scriptCache = null;
      try {
        scriptCache = CacheService.getScriptCache();
      } catch (cacheInitErr) {}

      const CACHE_TTL_SEC = 21600; // 6 hours
      const makeCacheKey = (prefix, raw) => {
        const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, prefix + "::" + raw);
        let hex = "";
        for (let i = 0; i < digest.length; i++) {
          const v = (digest[i] + 256) % 256;
          hex += (v < 16 ? "0" : "") + v.toString(16);
        }
        return prefix + "_" + hex;
      };

      const readCacheJson = (key) => {
        if (forceRefresh || !scriptCache) return null;
        try {
          const hit = scriptCache.get(key);
          return hit ? JSON.parse(hit) : null;
        } catch (e) {
          return null;
        }
      };

      const writeCacheJson = (key, obj) => {
        if (!scriptCache) return;
        try {
          scriptCache.put(key, JSON.stringify(obj), CACHE_TTL_SEC);
        } catch (e) {}
      };

      let rootFolder = null;
      let rootFolderName = "Delivered_Picture";
      const rootMetaKey = makeCacheKey("rfm", rootFolderId);
      const cachedRootMeta = readCacheJson(rootMetaKey);
      if (cachedRootMeta && cachedRootMeta.name) {
        rootFolderName = cachedRootMeta.name;
      }

      const ensureRootFolder = () => {
        if (rootFolder) return rootFolder;
        rootFolder = DriveApp.getFolderById(rootFolderId);
        rootFolderName = String(rootFolder.getName() || "Delivered_Picture");
        writeCacheJson(rootMetaKey, { name: rootFolderName });
        return rootFolder;
      };

      // Validate root folder on single-call miss or when cache has no root metadata
      if (!cachedRootMeta) {
        try {
          ensureRootFolder();
        } catch (rootErr) {
          return response({
            error: "ไม่สามารถเข้าถึงโฟลเดอร์รูปจัดส่งงานออนไลน์ได้ กรุณาตรวจสอบสิทธิ์แชร์โฟลเดอร์ให้บัญชี Apps Script (" + rootErr.toString() + ")"
          }, 400);
        }
      }

      const rootFolderNameLower = String(rootFolderName || "").trim().toLowerCase();
      const folderObjCache = {};
      const folderFilesCache = {};

      const getSubFolderCached = (parentFolder, parentId, segName) => {
        const memKey = parentId + "::" + segName;
        if (Object.prototype.hasOwnProperty.call(folderObjCache, memKey)) {
          return folderObjCache[memKey];
        }
        const cacheKey = makeCacheKey("fld", memKey);
        const cachedFolderId = readCacheJson(cacheKey);
        if (cachedFolderId && cachedFolderId.id) {
          try {
            const fById = DriveApp.getFolderById(cachedFolderId.id);
            folderObjCache[memKey] = fById;
            return fById;
          } catch (e) {}
        }
        const iter = parentFolder.getFoldersByName(segName);
        if (iter.hasNext()) {
          const found = iter.next();
          folderObjCache[memKey] = found;
          writeCacheJson(cacheKey, { id: found.getId() });
          return found;
        }
        folderObjCache[memKey] = null;
        return null;
      };

      // Single-pass scan: read all files in a job folder once (1 Drive call instead of 3)
      const getFolderFilesMap = (folder) => {
        const fId = folder.getId();
        if (Object.prototype.hasOwnProperty.call(folderFilesCache, fId)) {
          return folderFilesCache[fId];
        }
        const map = {};
        const iter = folder.getFiles();
        while (iter.hasNext()) {
          const file = iter.next();
          const name = String(file.getName() || "");
          map[name.toLowerCase()] = file;
        }
        folderFilesCache[fId] = map;
        return map;
      };

      const buildFoundResult = (fileId, fileName, mimeType, fileObj) => {
        const item = {
          found: true,
          fileId: fileId,
          fileName: fileName,
          mimeType: mimeType || "image/jpeg",
          webViewLink: "https://drive.google.com/file/d/" + fileId + "/view",
          previewUrl: "https://drive.google.com/thumbnail?id=" + fileId + "&sz=w480",
          thumbnailUrl: "https://drive.google.com/thumbnail?id=" + fileId + "&sz=w1200",
          fullUrl: "https://drive.google.com/thumbnail?id=" + fileId + "&sz=w1600"
        };

        if (includeDataUrl) {
          try {
            const targetFile = fileObj || DriveApp.getFileById(fileId);
            const fileSize = targetFile.getSize();
            if (fileSize > 0 && fileSize <= 4 * 1024 * 1024) {
              const bytes = targetFile.getBlob().getBytes();
              item.dataUrl = "data:" + item.mimeType + ";base64," + Utilities.base64Encode(bytes);
            }
          } catch (blobErr) {}
        }

        return item;
      };

      const resolveSinglePath = (rawPath) => {
        const cleanRaw = String(rawPath || "").trim();
        if (!cleanRaw) {
          return { found: false, reason: "empty" };
        }
        if (/^https?:\\/\\//i.test(cleanRaw)) {
          return { found: true, directUrl: cleanRaw };
        }

        const normalized = cleanRaw.replace(/\\\\/g, "/").replace(/^\\/+|\\/+$/g, "");
        const segments = normalized.split("/").filter((s) => s && s !== "." && s !== "..");
        if (segments.length === 0) {
          return { found: false, reason: "invalid_path" };
        }

        const pathCacheKey = makeCacheKey("pth", rootFolderId + "::" + normalized.toLowerCase());
        const cachedFile = readCacheJson(pathCacheKey);
        if (cachedFile && cachedFile.fileId) {
          return buildFoundResult(cachedFile.fileId, cachedFile.fileName || segments[segments.length - 1], cachedFile.mimeType || "image/jpeg", null);
        }

        // Strip leading root folder name if path starts with e.g. "Delivered_Picture/..."
        let startIdx = 0;
        if (segments.length > 1 && segments[0].toLowerCase() === rootFolderNameLower) {
          startIdx = 1;
        }

        let currentFolder;
        try {
          currentFolder = ensureRootFolder();
        } catch (rootErr) {
          return { found: false, reason: "root_error" };
        }
        let currentParentId = rootFolderId;

        for (let i = startIdx; i < segments.length - 1; i++) {
          currentFolder = getSubFolderCached(currentFolder, currentParentId, segments[i]);
          if (!currentFolder) {
            return { found: false, reason: "folder_not_found", missingSegment: segments[i] };
          }
          currentParentId = currentFolder.getId();
        }

        const targetFileName = segments[segments.length - 1];
        const filesMap = getFolderFilesMap(currentFolder);
        const matchedFile = filesMap[targetFileName.toLowerCase()] || null;

        if (!matchedFile) {
          return { found: false, reason: "file_not_found", fileName: targetFileName };
        }

        const fileId = matchedFile.getId();
        const fileName = matchedFile.getName();
        const mimeType = matchedFile.getMimeType() || "image/jpeg";
        writeCacheJson(pathCacheKey, { fileId: fileId, fileName: fileName, mimeType: mimeType });
        return buildFoundResult(fileId, fileName, mimeType, matchedFile);
      };

      if (action === "batchResolveDrivePhotos") {
        const items = Array.isArray(payload.items) ? payload.items.slice(0, 15) : [];
        const results = {};
        for (let i = 0; i < items.length; i++) {
          const entry = items[i];
          if (!entry || !entry.id || !entry.paths) continue;
          const entryPhotos = {};
          const slotKeys = Object.keys(entry.paths);
          for (let k = 0; k < slotKeys.length; k++) {
            const sk = slotKeys[k];
            entryPhotos[sk] = resolveSinglePath(entry.paths[sk]);
          }
          results[String(entry.id)] = entryPhotos;
        }
        return response({
          success: true,
          rootFolderId: rootFolderId,
          rootFolderName: rootFolderName,
          results: results
        });
      }

      const rawPaths = payload.paths || {};
      const keys = Object.keys(rawPaths);
      const photos = {};
      for (let k = 0; k < keys.length; k++) {
        const key = keys[k];
        photos[key] = resolveSinglePath(rawPaths[key]);
      }

      return response({
        success: true,
        rootFolderId: rootFolderId,
        rootFolderName: rootFolderName,
        photos: photos
      });
    }

    // Google Drive Photo Upload (Storefront & Check-in)
    if (action === "uploadDrivePhoto") {
      const parentFolderId = String(payload.parentFolderId || "1OMgGdY7DM78UviFNLJ-Wi_t_ayjsH5V4").trim();
      const category = payload.category === "checkin" ? "checkin" : "storefront";
      const rawStoreName = String(payload.storeName || "ร้านค้าใหม่")
        .trim()
        .replace(/[\\\\/:*?"<>|\\r\\n]+/g, " ")
        .replace(/\\s+/g, " ")
        .trim();
      const storeName = rawStoreName || "ร้านค้าใหม่";
      const slotNumber = payload.slotNumber || 1;
      const base64Data = payload.base64Data;
      const mimeType = payload.mimeType || "image/jpeg";

      if (!base64Data) {
        return response({ error: "Missing base64Data" }, 400);
      }

      let targetFolder = DriveApp.getFolderById(parentFolderId);
      let fileName = "";

      if (category === "checkin") {
        // Optional root subfolder when check-in folder is not separated yet
        if (payload.useCheckInRootSubfolder) {
          targetFolder = getOrCreateSubFolder(targetFolder, "รูปการเช็คอิน");
        }
        if (Array.isArray(payload.subFolderPath) && payload.subFolderPath.length > 0) {
          for (var pIdx = 0; pIdx < payload.subFolderPath.length && pIdx < 4; pIdx++) {
            var segName = String(payload.subFolderPath[pIdx] || "").trim();
            if (segName) {
              targetFolder = getOrCreateSubFolder(targetFolder, segName);
            }
          }
        } else {
          const subFolderName = String(payload.subFolderName || "").trim();
          if (subFolderName) {
            targetFolder = getOrCreateSubFolder(targetFolder, subFolderName);
          }
        }
        const rawCustomName = String(payload.customFileName || "")
          .trim()
          .replace(/[\\\\/:*?"<>|\\r\\n]+/g, " ")
          .replace(/\\s+/g, " ")
          .trim();
        fileName = rawCustomName || (storeName + "_checkin.jpg");
      } else {
        targetFolder = getOrCreateSubFolder(targetFolder, storeName);
        const rawCustomName = String(payload.customFileName || "")
          .trim()
          .replace(/[\\\\/:*?"<>|\\r\\n]+/g, " ")
          .replace(/\\s+/g, " ")
          .trim();
        fileName = rawCustomName || (storeName + " รูปที่ " + slotNumber + ".jpg");
      }

      const bytes = Utilities.base64Decode(base64Data);
      const blob = Utilities.newBlob(bytes, mimeType, fileName);
      const file = targetFolder.createFile(blob);

      try {
        file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      } catch (permErr) {}

      const fileId = file.getId();
      return response({
        success: true,
        fileId: fileId,
        fileName: file.getName(),
        folderId: targetFolder.getId(),
        folderName: targetFolder.getName(),
        webViewLink: "https://drive.google.com/file/d/" + fileId + "/view"
      });
    }

    if (action === "deleteDrivePhoto") {
      const fileId = payload.fileId;
      if (!fileId) {
        return response({ error: "Missing fileId" }, 400);
      }
      try {
        DriveApp.getFileById(fileId).setTrashed(true);
      } catch (delErr) {}
      return response({ success: true });
    }

    const spreadsheetId = payload.spreadsheetId;
    if (!spreadsheetId) {
      return response({ error: "Missing spreadsheetId" }, 400);
    }
    
    // Open the spreadsheet
    const ss = SpreadsheetApp.openById(spreadsheetId);
    
    if (action === "getAllData") {
      const sheets = ss.getSheets();
      const result = {};
      for (let i = 0; i < sheets.length; i++) {
        const s = sheets[i];
        result[s.getName()] = { values: s.getDataRange().getValues() };
      }
      return response(result);
    }

    const sheetName = payload.sheet;
    let sheet;
    
    if (sheetName) {
      sheet = ss.getSheetByName(sheetName);
    }
    
    if (action === "getData") {
      if (!sheet) return response({ error: "Sheet not found: " + sheetName }, 404);
      const values = sheet.getDataRange().getValues();
      return response({ values: values });
    }
    else if (action === "addSheet") {
      if (!sheet) {
        ss.insertSheet(sheetName);
      }
      return response({ success: true });
    }
    else if (action === "appendRow") {
      if (!sheet) {
        sheet = ss.insertSheet(sheetName);
      }
      sheet.appendRow(payload.rowData);
      return response({ success: true });
    }
    else if (action === "appendRows") {
      if (!sheet) {
        sheet = ss.insertSheet(sheetName);
      }
      if (payload.rowsData && payload.rowsData.length > 0) {
        sheet.getRange(sheet.getLastRow() + 1, 1, payload.rowsData.length, payload.rowsData[0].length).setValues(payload.rowsData);
      }
      return response({ success: true });
    }
    else if (action === "updateRows") {
      if (!sheet) return response({ error: "Sheet not found" }, 404);
      const rowIndices = payload.rowIndices; 
      if (rowIndices && rowIndices.length > 0) {
        const sorted = rowIndices.sort((a,b) => b - a);
        for (let idx of sorted) {
          try { sheet.deleteRow(idx); } catch(e) {}
        }
      }
      if (payload.rowsData && payload.rowsData.length > 0) {
        sheet.getRange(sheet.getLastRow() + 1, 1, payload.rowsData.length, payload.rowsData[0].length).setValues(payload.rowsData);
      }
      return response({ success: true });
    }
    else if (action === "updateRow") {
      if (!sheet) return response({ error: "Sheet not found" }, 404);
      const rowIndex = payload.rowIndex;
      const rowData = payload.rowData;
      sheet.getRange(rowIndex, 1, 1, rowData.length).setValues([rowData]);
      return response({ success: true });
    }
    else if (action === "updateCell") {
      if (!sheet) return response({ error: "Sheet not found: " + sheetName }, 404);
      const lastRow = sheet.getLastRow();
      const lastCol = sheet.getLastColumn();
      if (lastRow < 2 || lastCol < 1) {
        return response({ error: "Sheet has no data rows" }, 404);
      }

      const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) {
        return String(h || "").trim().toLowerCase();
      });

      let targetCol = Number(payload.columnIndex) || 0;
      if (payload.columnName) {
        const wantCol = String(payload.columnName).trim().toLowerCase();
        const foundColIdx = headers.indexOf(wantCol);
        if (foundColIdx !== -1) {
          targetCol = foundColIdx + 1;
        }
      }
      if (!targetCol || targetCol < 1 || targetCol > lastCol) {
        return response({ error: "Column not found: " + (payload.columnName || payload.columnIndex) }, 400);
      }

      let targetRow = Number(payload.rowIndex) || 0;
      const matchColName = payload.matchColumnName ? String(payload.matchColumnName).trim().toLowerCase() : "";
      const matchVal = payload.matchValue !== undefined && payload.matchValue !== null
        ? String(payload.matchValue).trim()
        : "";

      if (matchColName && matchVal) {
        const matchColIdx = headers.indexOf(matchColName);
        if (matchColIdx !== -1) {
          const matchCol = matchColIdx + 1;
          let matched = false;
          if (targetRow >= 2 && targetRow <= lastRow) {
            const currentKey = String(sheet.getRange(targetRow, matchCol).getValue() || "").trim();
            if (currentKey === matchVal) {
              matched = true;
            }
          }
          if (!matched) {
            // Fallback scan from newest (bottom) to top in case rows shifted
            const colVals = sheet.getRange(2, matchCol, lastRow - 1, 1).getValues();
            for (let i = colVals.length - 1; i >= 0; i--) {
              if (String(colVals[i][0] || "").trim() === matchVal) {
                targetRow = i + 2;
                matched = true;
                break;
              }
            }
          }
          if (!matched) {
            return response({ error: "Row not found for " + payload.matchColumnName + ": " + matchVal }, 404);
          }
        }
      }

      if (!targetRow || targetRow < 2 || targetRow > lastRow) {
        return response({ error: "Invalid rowIndex: " + targetRow }, 400);
      }

      const cellValue = payload.value !== undefined ? payload.value : "";
      sheet.getRange(targetRow, targetCol).setValue(cellValue);
      return response({
        success: true,
        sheet: sheetName,
        rowIndex: targetRow,
        columnIndex: targetCol,
        value: cellValue
      });
    }
    else if (action === "deleteRow") {
      if (!sheet) return response({ error: "Sheet not found" }, 404);
      const rowIndex = payload.rowIndex;
      sheet.deleteRow(rowIndex);
      return response({ success: true });
    }
    
    return response({ error: "Invalid action" }, 400);
    
  } catch (error) {
    return response({ error: error.toString() }, 500);
  }
}

// Function to handle CORS Preflight requests for safety
function doOptions(e) {
  return response({ status: "ok" });
}

// Standardized response with JSON
function response(data, code = 200) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

// Support GET requests for testing
function doGet(e) {
  return response({ status: "ok", message: "GAS Backend is running successfully v7 (Fast trackOrder + Sheets + updateCell + Drive Photos)" });
}
`;
