#!/usr/bin/env node
/**
 * Import an editor project JSON into the normalized Oracle schema.
 *
 *   node tools/db-import.mjs path\to\project.json
 *
 * This is a one-way import for the current editor format.
 * It replaces the project with the same PROJECT_ID.
 */
import "./db-env.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import oracledb from "oracledb";
import { readZip } from "./zip-store.mjs";

oracledb.outFormat = oracledb.OUT_FORMAT_OBJECT;
oracledb.autoCommit = false;

const file = process.argv[2];
if (!file) {
  console.error("Usage: node tools/db-import.mjs <project.json>");
  process.exit(1);
}

const cfg = {
  user: process.env.FMV_DB_USER || "fmv_editor",
  password: process.env.FMV_DB_PASSWORD,
  connectString: process.env.FMV_DB_CONNECT || "127.0.0.1:1521/FREEPDB1",
};

const uuid = () => crypto.randomUUID();
const now = new Date();
const text = (value) => (value == null ? null : String(value));
const num = (value, fallback = null) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

function fieldList(project) {
  if (Array.isArray(project.fields) && project.fields.length) return project.fields;
  return (project.variables || []).map((v) => ({
    id: v.name,
    label: v.desc || v.name,
    type: v.type === "int" ? "number" : v.type === "bool" ? "boolean" : v.type === "enum" ? "enum" : "text",
    default: v.default,
    options: v.values,
  }));
}

async function main() {
  const inputPath = path.resolve(file);
  const raw = await fs.readFile(inputPath);
  let project;
  let mediaFiles = {};
  if (raw[0] === 0x50 && raw[1] === 0x4b) {
    const files = readZip(raw);
    const projectBytes = files["project.json"];
    if (!projectBytes) throw new Error("zip 中没有 project.json");
    project = JSON.parse(Buffer.from(projectBytes).toString("utf8"));
    for (const [name, bytes] of Object.entries(files)) {
      if (name.startsWith("media/")) mediaFiles[name] = Buffer.from(bytes);
    }
  } else {
    project = JSON.parse(raw.toString("utf8"));
  }
  const projectId = text(project.meta?.id) || uuid();
  const moneyId = "money_" + crypto.createHash("sha256").update(projectId).digest("hex").slice(0, 29);
  const affectionPlaceholderId = "affp_" + moneyId.slice(6);
  const fields = [...fieldList(project)];
  if (!fields.some((field) => field.id === "money")) {
    fields.push({ id: moneyId, label: "金额", type: "number", default: Number(project.meta?.settings?.wallet?.initial) || 0 });
  }
  fields.push({ id: affectionPlaceholderId, label: "未选好感度角色", type: "number" });
  const fieldIds = new Map(fields.map((f) => [String(f.id || f.name), String(f.id || f.name)]));
  if (!fieldIds.has("money")) fieldIds.set("money", moneyId);
  fieldIds.set("affection", affectionPlaceholderId);
  const nodeIds = new Set((project.nodes || []).map((n) => String(n.id)));

  const connection = await oracledb.getConnection(cfg);
  const id = (prefix) => `${prefix}-${uuid().slice(0, 8)}`;
  const conditionIds = new Map();

  async function insertCondition(condition, label) {
    if (!condition) return null;
    const key = JSON.stringify(condition);
    if (conditionIds.has(key)) return conditionIds.get(key);
    const conditionId = uuid();
    conditionIds.set(key, conditionId);
    await connection.execute(
      `INSERT INTO FMV_CONDITIONS (CONDITION_ID, PROJECT_ID, CONDITION_MODE, LABEL)
       VALUES (:id, :projectId, :conditionMode, :label)`,
      {
        id: conditionId,
        projectId,
        conditionMode: condition.mode === "any" ? "any" : "all",
        label: label || condition.label || null,
      }
    );
    const rules = Array.isArray(condition.rules) ? condition.rules : [];
    let order = 0;
    for (const rule of rules) {
      const fieldId = fieldIds.get(String(rule.field));
      if (!fieldId) continue;
      await connection.execute(
        `INSERT INTO FMV_CONDITION_RULES
           (RULE_ID, CONDITION_ID, FIELD_ID, OPERATOR_CODE, VALUE_TEXT, SORT_ORDER)
         VALUES (:id, :conditionId, :fieldId, :operatorCode, :ruleValue, :orderNo)`,
        {
          id: uuid(),
          conditionId,
          fieldId,
          operatorCode: text(rule.op) || "==",
          ruleValue: text(rule.value),
          orderNo: order++,
        }
      );
    }
    return conditionId;
  }

  async function insertEdge(fromNodeId, port, toNodeId, condition, label) {
    if (!toNodeId || !nodeIds.has(String(toNodeId))) return;
    const conditionId = await insertCondition(condition, null);
    await connection.execute(
      `INSERT INTO FMV_EDGES
         (EDGE_ID, PROJECT_ID, FROM_NODE_ID, FROM_PORT, TO_NODE_ID, CONDITION_ID, EDGE_LABEL, SORT_ORDER)
       VALUES (:id, :projectId, :fromId, :port, :toId, :conditionId, :label, :orderNo)`,
      {
        id: uuid(),
        projectId,
        fromId: fromNodeId,
        port,
        toId: toNodeId,
        conditionId,
        label: label || null,
        orderNo: 0,
      }
    );
  }

  try {
    // Additive migration for databases created before wallet support.
    const columns = [
      ["FMV_PROJECT_SETTINGS", "WALLET_JSON", "VARCHAR2(1000)"],
      ["FMV_PROJECT_SETTINGS", "BUTTON_LAYOUT_JSON", "CLOB"],
      ["FMV_PROJECT_SETTINGS", "DETACHED_EVENTS_JSON", "CLOB"],
      ["FMV_PROJECT_SETTINGS", "JOURNAL_STYLE_JSON", "CLOB"],
      ["FMV_PROJECT_SETTINGS", "CHAPTERS_JSON", "CLOB"],
      ["FMV_PROJECT_SETTINGS", "GAMEPLAY_DEMO_JSON", "CLOB"],
      ["FMV_NODES", "MONEY_DELTA", "NUMBER(15,0)"],
      ["FMV_NODES", "INTERACTION_JSON", "CLOB"],
    ];
    for (const [table, column, type] of columns) {
      const existing = await connection.execute(
        "SELECT 1 FROM USER_TAB_COLUMNS WHERE TABLE_NAME = :tableName AND COLUMN_NAME = :columnName",
        { tableName: table, columnName: column }
      );
      if (!existing.rows.length) {
        try { await connection.execute("ALTER TABLE " + table + " ADD (" + column + " " + type + ")"); }
        catch (error) { if (error.errorNum !== 1430) throw error; }
      }
    }
    if ((project.nodes || []).some((node) => node.type === "qte")) {
      const result = await connection.execute(
        "SELECT CONSTRAINT_NAME FROM USER_CONSTRAINTS WHERE TABLE_NAME = 'FMV_NODES' AND CONSTRAINT_NAME IN ('CK_FMV_NODES_TYPE','CK_FMV_NODES_TYPE_V2')"
      );
      const names = result.rows.map((row) => row.CONSTRAINT_NAME ?? row[0]);
      if (!names.includes("CK_FMV_NODES_TYPE_V2")) {
        try {
          await connection.execute("ALTER TABLE FMV_NODES ADD CONSTRAINT CK_FMV_NODES_TYPE_V2 CHECK (NODE_TYPE IN ('scene','choice','ending','if','switch','branch_end','qte'))");
        } catch (error) { if (error.errorNum !== 2264) throw error; }
      }
      if (names.includes("CK_FMV_NODES_TYPE")) {
        try { await connection.execute("ALTER TABLE FMV_NODES DROP CONSTRAINT CK_FMV_NODES_TYPE"); }
        catch (error) { if (error.errorNum !== 2443) throw error; }
      }
    }
    await connection.execute("DELETE FROM FMV_PROJECTS WHERE PROJECT_ID = :projectId", { projectId });

    await connection.execute(
      `INSERT INTO FMV_PROJECTS (PROJECT_ID, TITLE, SUBTITLE, PROJECT_VERSION, SCHEMA_VERSION, REVISION, CREATED_AT, UPDATED_AT)
       VALUES (:projectId, :title, :subtitle, :projectVersion, :schemaVersion, :revision, :createdAt, :updatedAt)`,
      {
        projectId,
        title: text(project.meta?.title) || "Untitled",
        subtitle: text(project.meta?.subtitle),
        projectVersion: text(project.meta?.version),
        schemaVersion: num(project.meta?.schemaVersion, 1),
        revision: num(project.meta?.revision, 1),
        createdAt: now,
        updatedAt: now,
      }
    );

    await connection.execute(
      `INSERT INTO FMV_PROJECT_SETTINGS
         (PROJECT_ID, ENTRY_NODE_ID, RESOLUTION, FPS, ASPECT, LOCALE, AUTOSAVE, WALLET_JSON, BUTTON_LAYOUT_JSON, DETACHED_EVENTS_JSON, JOURNAL_STYLE_JSON, CHAPTERS_JSON, GAMEPLAY_DEMO_JSON)
       VALUES (:projectId, :entry, :resolution, :fps, :aspect, :locale, 1, :wallet, :buttonLayout, :detachedEvents, :journalStyle, :chapters, :gameplayDemo)`,
      {
        projectId,
        entry: text(project.meta?.settings?.entry),
        resolution: text(project.meta?.settings?.resolution),
        fps: num(project.meta?.settings?.fps, 24),
        aspect: text(project.meta?.settings?.aspect),
        locale: text(project.meta?.settings?.locale),
        wallet: project.meta?.settings?.wallet ? JSON.stringify(project.meta.settings.wallet) : null,
        gameplayDemo: { type: oracledb.CLOB, val: project.meta?.settings?.gameplayDemo ? JSON.stringify(project.meta.settings.gameplayDemo) : null },
        chapters: { type: oracledb.CLOB, val: JSON.stringify({
          chapters: project.chapters || [],
          chapterOneRestored: Boolean(project.meta?.chapterOneRestored),
          assignment: Object.fromEntries((project.nodes || []).map((node) => [node.id, node.chapter || "chapter_0"])),
        }) },
        journalStyle: { type: oracledb.CLOB, val: project.meta?.settings?.journalAppearance ? JSON.stringify(project.meta.settings.journalAppearance) : null },
        detachedEvents: { type: oracledb.CLOB, val: project.meta?.settings?.detachedEvents?.length ? JSON.stringify(project.meta.settings.detachedEvents) : null },
        buttonLayout: {
          type: oracledb.CLOB,
          val: project.meta?.settings?.buttonLayout ? JSON.stringify(project.meta.settings.buttonLayout) : null,
        },
      }
    );

    for (const [index, field] of fields.entries()) {
      await connection.execute(
        `INSERT INTO FMV_FIELDS (FIELD_ID, PROJECT_ID, LABEL, FIELD_TYPE, DEFAULT_VALUE, SORT_ORDER)
         VALUES (:id, :projectId, :label, :fieldType, :defaultValue, :orderNo)`,
        {
          id: text(field.id || field.name),
          projectId,
          label: text(field.label || field.name) || "field",
          fieldType: ["number", "text", "boolean", "enum"].includes(field.type) ? field.type : "text",
          defaultValue: field.default == null ? null : String(field.default),
          orderNo: index,
        }
      );
      const options = Array.isArray(field.options) ? field.options : Array.isArray(field.values) ? field.values : [];
      for (const [optionIndex, option] of options.entries()) {
        await connection.execute(
          `INSERT INTO FMV_FIELD_OPTIONS (OPTION_ID, FIELD_ID, OPTION_VALUE, SORT_ORDER)
           VALUES (:id, :fieldId, :optionValue, :orderNo)`,
          {
            id: uuid(),
            fieldId: text(field.id || field.name),
            optionValue: text(option),
            orderNo: optionIndex,
          }
        );
      }
    }

    for (const asset of project.assets || []) {
      const type = ["video", "image", "audio", "font"].includes(asset.type) ? asset.type : "video";
      const assetId = text(asset.id) || id("asset");
      const contentKey = Object.keys(mediaFiles).find((name) => name.startsWith(`media/${asset.id}.`));
      const contentBlob = contentKey ? mediaFiles[contentKey] : null;
      await connection.execute(
        `INSERT INTO FMV_ASSETS
           (ASSET_ID, PROJECT_ID, ASSET_TYPE, NAME, FILE_NAME, MIME_TYPE, POSTER_URI,
            DURATION, WIDTH, HEIGHT, FPS, ASSET_STATUS, ASSET_VERSION, NOTE_TEXT,
            STORAGE_KIND, STORAGE_URI, IS_LOCAL, SIZE_BYTES, CREATED_AT, UPDATED_AT)
         VALUES (:id, :projectId, :assetType, :name, :fileName, :mime, :posterUri,
                 :duration, :width, :height, :fps, :assetStatus, :assetVersion, :noteText,
                 :storageKind, :storageUri, :isLocal, :sizeBytes, :createdAt, :updatedAt)`,
        {
          id: assetId,
          projectId,
          assetType: type,
          name: text(asset.name) || "asset",
          fileName: text(asset.fileName),
          mime: asset.type === "video" ? "video/mp4" : null,
          posterUri: text(asset.poster),
          duration: num(asset.duration, null),
          width: num(asset.width, null),
          height: num(asset.height, null),
          fps: num(asset.fps, null),
          assetStatus: ["draft", "review", "approved"].includes(asset.status) ? asset.status : "draft",
          assetVersion: text(asset.version),
          noteText: text(asset.note),
          storageKind: contentBlob ? "db" : asset.file ? "file" : "db",
          storageUri: text(asset.file),
          isLocal: asset.local ? 1 : 0,
          sizeBytes: contentBlob ? contentBlob.length : num(asset.size, null),
          createdAt: now,
          updatedAt: now,
        }
      );

      for (const [tagIndex, tag] of (asset.tags || []).entries()) {
        await connection.execute(
          `INSERT INTO FMV_ASSET_TAGS (ASSET_TAG_ID, ASSET_ID, TAG_TEXT, SORT_ORDER)
           VALUES (:id, :assetId, :tagText, :orderNo)`,
          { id: uuid(), assetId, tagText: text(tag), orderNo: tagIndex }
        );
      }

      if (contentBlob) {
        await connection.execute(
          `INSERT INTO FMV_ASSET_CONTENTS (ASSET_ID, CONTENT, CONTENT_LENGTH)
           VALUES (:id, :content, :contentLength)`,
          { id: assetId, content: contentBlob, contentLength: contentBlob.length }
        );
      }
    }

    const assetIds = new Set((project.assets || []).map((a) => String(a.id)));
  const deferredChoices = [];
  const deferredEdges = [];
  const deferredBranchReturns = [];
    for (const [index, node] of (project.nodes || []).entries()) {
      const nodeId = String(node.id);
      const nodeType = ["scene", "choice", "ending", "if", "switch", "branch_end", "qte"].includes(node.type) ? node.type : "scene";
      await connection.execute(
        `INSERT INTO FMV_NODES
           (NODE_ID, PROJECT_ID, NODE_TYPE, NODE_CODE, TITLE, SORT_ORDER, CREATED_AT, UPDATED_AT, MONEY_DELTA)
         VALUES (:id, :projectId, :nodeType, :code, :title, :orderNo, :createdAt, :updatedAt, :moneyDelta)`,
        {
          id: nodeId,
          projectId,
          nodeType,
          moneyDelta: nodeType === "scene" ? Math.trunc(num(node.moneyDelta, 0)) : null,
          code: text(node.code),
          title: text(node.title) || "",
          orderNo: index,
          createdAt: now,
          updatedAt: now,
        }
      );

      await connection.execute(
        `INSERT INTO FMV_NODE_MEDIA (NODE_ID, CLIP_ASSET_ID, IN_POINT, OUT_POINT)
         VALUES (:id, :clipId, :inPoint, :outPoint)`,
        {
          id: nodeId,
          clipId: node.clipId && assetIds.has(String(node.clipId)) ? String(node.clipId) : null,
          inPoint: num(node.in, 0),
          outPoint: num(node.out, 0),
        }
      );

      await connection.execute(
        `INSERT INTO FMV_NODE_LAYOUT (NODE_ID, POS_X, POS_Y, WIDTH, HEIGHT)
         VALUES (:id, :x, :y, :w, :h)`,
        {
          id: nodeId,
          x: num(node.x, 0),
          y: num(node.y, 0),
          w: num(node.w, null),
          h: num(node.h, null),
        }
      );

      const interaction = node.type === "qte" ? { qte: node.qte || {} } : node.choice ? {
        choiceSettings: node.choice,
        timerEnabled: node.choice.timerEnabled,
        timeoutNext: node.choice.timeoutNext,
        timerTrack: node.choice.timerTrack,
        timerFill: node.choice.timerFill,
        sound: node.choice.sound,
        music: node.choice.music,
        musicVolume: node.choice.musicVolume,
        zoom: node.choice.zoom,
        ...Object.fromEntries(["timerX", "timerY", "timerWidth", "timerHeight", "fadeIn", "fadeOut"].map((key) => [key, node.choice[key]])),
        optionTreeTitles: node.choice.options?.map((option) => option.treeTitle || null),
        optionPositions: node.choice.options?.map((option) => option.position || null),
        defaultOptionIndex: (node.choice.options || []).findIndex((option) =>
          node.choice.defaultOptionId && option.id === node.choice.defaultOptionId),
      } : (node.affectionEvents?.length || node.journalEvents?.length || node.treeTitle) ? { affectionEvents: node.affectionEvents, journalEvents: node.journalEvents, treeTitle: node.treeTitle } : null;
      if (interaction) {
        await connection.execute("UPDATE FMV_NODES SET INTERACTION_JSON = :value WHERE NODE_ID = :id", {
          id: nodeId,
          value: { type: oracledb.CLOB, val: JSON.stringify(interaction) },
        });
      }

      if (node.choice) {
        const style = node.choice.style || {};
        await connection.execute(
          `INSERT INTO FMV_NODE_CHOICE
             (NODE_ID, PROMPT_TEXT, TIMEOUT_SECONDS, LAYOUT_MODE, POS_X, POS_Y,
              BUTTON_WIDTH, STYLE_IMAGE, TEXT_COLOR, FONT_SIZE, IMAGE_FIT)
           VALUES (:id, :prompt, :timeout, :layoutMode, :posX, :posY,
                   :buttonWidth, :styleImage, :textColor, :fontSize, :imageFit)`,
          {
            id: nodeId,
            prompt: text(node.choice.prompt),
            timeout: num(node.choice.timeout, 0),
            layoutMode: ["bottom", "top", "center", "custom"].includes(style.layout) ? style.layout : "bottom",
            posX: num(style.x, 50),
            posY: num(style.y, 82),
            buttonWidth: num(style.width, 780),
            styleImage: text(style.image),
            textColor: text(style.textColor),
            fontSize: num(style.fontSize, 0),
            imageFit: style.imageFit === "contain" ? "contain" : "stretch",
          }
        );
      }

      const nodeConditionId = await insertCondition(node.condition, null);
      if (nodeConditionId) {
        await connection.execute(
          `INSERT INTO FMV_NODE_LOGIC (NODE_ID, CONDITION_ID, ON_FAIL, FALLBACK_NODE_ID)
           VALUES (:id, :conditionId, :onFail, :fallbackId)`,
          {
            id: nodeId,
            conditionId: nodeConditionId,
            onFail: ["stop", "fallback", "skip"].includes(node.onFail) ? node.onFail : "stop",
            fallbackId: node.fallback ? text(node.fallback) : null,
          }
        );
      }

      if (node.choice?.options) {
        for (const [optionIndex, option] of node.choice.options.entries()) {
          const conditionId = await insertCondition(option.condition || option.require, option.require?.label);
          const effects = [];
          for (const [field, value] of Object.entries(option.add || {})) {
            if (fieldIds.has(String(field))) effects.push({ field, type: "add", value });
          }
          for (const [field, value] of Object.entries(option.set || {})) {
            if (fieldIds.has(String(field))) effects.push({ field, type: "set", value });
          }
          deferredChoices.push({
            nodeId,
            orderNo: optionIndex,
            text: text(option.text) || `Choice ${optionIndex + 1}`,
            hint: text(option.hint),
            targetId: nodeIds.has(String(option.target)) ? String(option.target) : null,
            conditionId,
            effects,
          });
          if (option.target) {
            deferredEdges.push({
              from: nodeId,
              port: `option:${option.id || optionIndex}`,
              to: option.target,
              condition: option.condition || option.require,
              label: option.text,
            });
          }
        }
      }

      if (node.type === "choice" && node.choice?.timeoutNext) {
        deferredEdges.push({ from: nodeId, port: "choice-timeout", to: node.choice.timeoutNext, label: "超时" });
      }
      if (node.next) deferredEdges.push({ from: nodeId, port: "out", to: node.next, condition: node.nextCondition, label: null });
      if (node.trueNext) deferredEdges.push({ from: nodeId, port: "true", to: node.trueNext, condition: node.condition, label: null });
      if (node.falseNext) deferredEdges.push({ from: nodeId, port: "false", to: node.falseNext, condition: null, label: null });
      for (const [caseIndex, item] of (node.cases || []).entries()) {
        deferredEdges.push({ from: nodeId, port: `case:${item.id || caseIndex}`, to: item.next, condition: item.condition, label: item.label });
      }
      if (node.defaultNext) deferredEdges.push({ from: nodeId, port: "default", to: node.defaultNext, condition: null, label: null });
      if (node.type === "branch_end" && node.returnTo) {
        deferredBranchReturns.push({ nodeId, targetId: String(node.returnTo) });
      }
    }

    for (const item of deferredBranchReturns) {
      await connection.execute(
        `INSERT INTO FMV_BRANCH_RETURNS (NODE_ID, TARGET_NODE_ID) VALUES (:nodeId, :targetId)`,
        item
      );
    }

    for (const choice of deferredChoices) {
      const choiceId = id("choice");
      await connection.execute(
        `INSERT INTO FMV_CHOICES
           (CHOICE_ID, NODE_ID, SORT_ORDER, CHOICE_TEXT, HINT_TEXT, TARGET_NODE_ID, CONDITION_ID)
         VALUES (:id, :nodeId, :orderNo, :choiceText, :hintText, :targetId, :conditionId)`,
        {
          id: choiceId,
          nodeId: choice.nodeId,
          orderNo: choice.orderNo,
          choiceText: choice.text,
          hintText: choice.hint,
          targetId: choice.targetId,
          conditionId: choice.conditionId,
        }
      );
      for (const [effectIndex, effect] of choice.effects.entries()) {
        await connection.execute(
          `INSERT INTO FMV_CHOICE_EFFECTS
             (EFFECT_ID, CHOICE_ID, FIELD_ID, EFFECT_TYPE, VALUE_TEXT, SORT_ORDER)
           VALUES (:id, :choiceId, :fieldId, :effectType, :valueText, :orderNo)`,
          {
            id: uuid(),
            choiceId,
            fieldId: effect.field,
            effectType: effect.type,
            valueText: String(effect.value),
            orderNo: effectIndex,
          }
        );
      }
    }

    for (const edge of deferredEdges) {
      await insertEdge(edge.from, edge.port, edge.to, edge.condition, edge.label);
    }

    for (const [index, ending] of (project.endings || []).entries()) {
      await connection.execute(
        `INSERT INTO FMV_ENDINGS
           (ENDING_ID, PROJECT_ID, NODE_ID, TITLE, DESCRIPTION, ENDING_RANK, IMAGE_URI, SORT_ORDER)
         VALUES (:id, :projectId, :nodeId, :title, :description, :endingRank, :imageUri, :orderNo)`,
        {
          id: text(ending.id) || id("ending"),
          projectId,
          nodeId: nodeIds.has(String(ending.node || ending.nodeId)) ? String(ending.node || ending.nodeId) : null,
          title: text(ending.title) || `Ending ${index + 1}`,
          description: text(ending.desc || ending.description),
          endingRank: text(ending.rank),
          imageUri: text(ending.image),
          orderNo: index,
        }
      );
    }

    await connection.commit();
    console.log(`Imported project ${projectId}: ${(project.nodes || []).length} nodes, ${(project.assets || []).length} assets.`);
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    await connection.close();
  }
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
