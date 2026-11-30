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

export const GOOGLE_APPS_SCRIPT_CODE = `// กดปุ่ม "เรียกใช้ (Run)" ที่ฟังก์ชันนี้ 1 ครั้ง เพื่อกดอนุญาตสิทธิ์ Google Drive & Sheets
function authorizeDrive() {
  const rootName = DriveApp.getRootFolder().getName();
  const ssName = SpreadsheetApp.getActiveSpreadsheet() ? SpreadsheetApp.getActiveSpreadsheet().getName() : "OK";
  Logger.log("Permission granted! Drive Root: " + rootName + " | Sheet: " + ssName);
  return { driveRoot: rootName, sheet: ssName };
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
        const subFolderName = String(payload.subFolderName || "").trim();
        if (subFolderName) {
          targetFolder = getOrCreateSubFolder(targetFolder, subFolderName);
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
  return response({ status: "ok", message: "GAS Backend is running successfully v6 (Sheets + updateCell + Drive Storefront, Check-in & Delivery Photos)" });
}
`;
