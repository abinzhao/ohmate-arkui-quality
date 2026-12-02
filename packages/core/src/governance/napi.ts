import { GovernanceAnalysis } from './model.js';

const NATIVE = /\.(?:cpp|cc|cxx|h|hpp)$/i;
const CONSTRUCTOR = /__attribute__\s*\(\s*\(\s*constructor\s*\)\s*\)/;
const MODULE_REGISTER = /\bnapi_module_register\s*\(/;
const REGISTER_CALLBACK = /\bnm_register_func\b|\bnapi_value\s+(?:Init|NAPI_Init)\s*\(/;
const GLOBAL_INIT = /^\s*(?:static\s+)?(?:std::unique_ptr\s*<[^>]+>|[A-Za-z_]\w*\s*\*)\s+[A-Za-z_]\w*\s*=\s*(?:new\b|std::make_unique|make_unique|\{)/m;
const BUSINESS_CALL = /\b(?:new\s+[A-Za-z_]|std::make_unique|fopen|open\s*\(|std::ifstream|Connect|connect\s*\(|Execute|execute\s*\(|query\s*\()/;

function lineOf(text: string, index: number): number {
  let line = 1;
  for (let cursor = 0; cursor < index && cursor < text.length; cursor++) if (text.charCodeAt(cursor) === 10) line++;
  return line;
}

function rangeOf(snapshot: { text: string }, index: number): { start: number; end: number } {
  const start = index >= 0 ? index : 0;
  const end = Math.min(snapshot.text.length, start + 1);
  return { start, end };
}

/**
 * Text-level NAPI import side-effect review. It flags dlopen-time work such as
 * constructors, module registration and global object initialization; it does
 * not expand macros, evaluate conditionals or prove startup latency.
 */
export function analyzeNapi(a: GovernanceAnalysis) {
  const files = a.files.filter(file => NATIVE.test(file.file));
  if (!files.length) {
    a.missing('当前源码范围没有 C/C++ 文件；未执行 NAPI 加载副作用分析');
    a.finish();
    return;
  }
  const rows: (string | number)[][] = [];
  for (const snapshot of files) {
    const text = snapshot.text;
    const constructor = CONSTRUCTOR.exec(text);
    const register = MODULE_REGISTER.exec(text);
    const callback = REGISTER_CALLBACK.exec(text);
    const global = GLOBAL_INIT.exec(text);
    const create = [...text.matchAll(/\bnapi_create_reference\s*\(/g)].length;
    const remove = [...text.matchAll(/\bnapi_delete_reference\s*\(/g)].length;
    rows.push([snapshot.file, constructor ? '有' : '无', register ? '有' : '无', global ? '有' : '无', create, remove]);
    if (constructor)
      a.addRange(snapshot, 'NAPI-CONSTRUCTOR-SIDE-EFFECT', 'C++ 构造函数在 so 加载时执行',
        '核对构造函数中的全局初始化、I/O 和业务动作；导入副作用会计入启动路径。', rangeOf(snapshot, constructor.index).start,
        rangeOf(snapshot, constructor.index).end, 0.85);
    if (register)
      a.addRange(snapshot, 'NAPI-MODULE-REGISTER', 'napi_module_register 在模块加载时执行',
        '核对注册回调是否只做导出声明；业务初始化应迁到显式 init() 并由调用方触发。', rangeOf(snapshot, register.index).start,
        rangeOf(snapshot, register.index).end, 0.8);
    if (callback) {
      const bodyStart = callback.index, body = text.slice(bodyStart, Math.min(text.length, bodyStart + 6000));
      const business = BUSINESS_CALL.exec(body);
      if (business)
        a.addRange(snapshot, 'NAPI-REGISTER-BUSINESS-WORK', 'NAPI 注册回调内出现业务动作或资源创建',
          '将 I/O、数据库、网络和全局单例创建迁出注册回调；注册阶段只保留导出面。',
          rangeOf(snapshot, bodyStart + business.index).start, rangeOf(snapshot, bodyStart + business.index).end, 0.75);
    }
    if (global)
      a.addRange(snapshot, 'NAPI-GLOBAL-INIT', '文件作用域全局对象在加载期初始化',
        '改为首次使用时惰性创建并使用 call_once；核对析构与线程安全。', rangeOf(snapshot, global.index).start,
        rangeOf(snapshot, global.index).end, 0.8);
    if (create !== remove)
      a.addRange(snapshot, 'NAPI-REFERENCE-UNPAIRED', `napi_create_reference ${create} 次，napi_delete_reference ${remove} 次`,
        '按引用生命周期核对创建/删除配对；计数不一致是线索，跨文件与分支配对仍需人工复核。',
        rangeOf(snapshot, create ? text.indexOf('napi_create_reference') : 0).start,
        rangeOf(snapshot, create ? text.indexOf('napi_create_reference') : 0).end, 0.6);
  }
  a.section('NAPI 加载期结构', ['文件', '构造函数', '模块注册', '全局初始化', '创建引用', '删除引用'], rows);
  a.result.details.nativeFiles = files.map(file => file.file);
  a.result.notes.push('NAPI 结果来自文本级扫描；宏展开、条件编译、跨文件配对和真实启动耗时需另行验证。');
  a.finish();
}
