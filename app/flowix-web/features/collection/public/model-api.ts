/**
 * 集合文档的模型契约：解码 / 编码 / 校验 / 身份构造，以及只改元数据的修订。
 *
 * 外部 feature（表格、图墙、工作文档、工作区导航）只允许从这里读写集合文档结构，
 * 不要直接 import `../model` —— 那个模块有 34 个导出，其中一半是内部投影细节，
 * 一旦被外部按符号抓住，重构就没有余地了。
 */
export {
  createCollectionMetadata,
  createUuidV7,
  parseCollectionDocumentV2,
  parseCollectionSource,
  serializeCollectionDocumentV2,
  validateCollectionMetadata,
  collectionDisplayName,
  collectionSourceDomain,
  isLegacyCollectionSource,
  hasOnlyKeys,
  isRecord,
  reviseCollection,
} from '../model';

export type {
  CollectionType,
  CollectionDomain,
  CollectionMetadata,
  CollectionSource,
  CollectionDocumentV2,
} from '../model';
