import { parentPort, workerData } from 'node:worker_threads';
import { parseImportFile } from './importer';
import { combineExports, filterExport, verifySelection, type ExportSelection } from './exportFiles';

const { selection, selfName, batch } = workerData as { selection: ExportSelection; selfName: string; batch: boolean };
try {
  verifySelection(selection);
  const parts = selection.files.map(file => parseImportFile(file, { selfName, chats: [] }).parsed);
  const parsed = filterExport(batch ? combineExports(parts) : parts[0], selection.options);
  verifySelection(selection);
  parentPort!.postMessage({ parsed });
} catch (error) {
  const reason = error instanceof SyntaxError ? 'JSON 格式错误，请检查导出是否完整。' : (error as Error).message;
  parentPort!.postMessage({ error: reason });
}
