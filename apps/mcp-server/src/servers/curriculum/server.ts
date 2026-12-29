import { McpServer } from '@modelcontextprotocol/server'
import type { DataStore } from './data/loader.js'
import { registerAnswerTools } from './tools/answers.js'
import { registerDatasetTools } from './tools/datasets.js'
import { registerPrerequisiteTools } from './tools/prerequisites.js'
import { registerQuestionTools } from './tools/questions.js'
import { registerStandardTools } from './tools/standards.js'
import { registerStudyTools } from './tools/study.js'
import { registerTextbookTools } from './tools/textbook.js'
import { registerTextbookSourceTools } from './tools/textbook-source.js'
import { registerTopicTools } from './tools/topics.js'

/** MCP server implementation name. */
export const SERVER_NAME = 'kidpilot'
/** MCP server implementation version. */
export const SERVER_VERSION = '0.4.0'

/** Model-facing guidance published through MCP server instructions. */
export const SERVER_INSTRUCTIONS = [
  'KidPilot serves Chinese K-12 curriculum data from local datasets.',
  'Datasets are independent and complementary: they are never merged, and the same raw ID can mean different things in different datasets.',
  'Use canonical IDs of the form @author/project:raw_id (for example @xiaoyang111222/cn-math-taxonomy:cnm_p001) in tool calls and when citing results.',
  'Search tools query every dataset by default; pass dataset to narrow to one.',
  'Suggested workflow: list_datasets -> get_study_outline for a grade/term/subject -> get_chapter_resources for one chapter -> get_questions / check_answer; use search_topics / get_topic for topic detail, get_prerequisites for learning gaps, get_textbook_contents for legacy 沪教版 5·4 mappings, get_textbook_source to locate a local textbook PDF/OCR cache or get official obtain guidance (never auto-downloads), get_data_coverage for catalog/alignment gaps, and search_standards for curriculum standards.',
  'Study views compose independent catalog, alignment, and topic sources at query time without merging datasets: keep each canonical ID, dataset, license, alignment review_status, and unresolved/gap marker visible. English grade 2 term 1 follows Shanghai Air Classroom (上海空中课堂); math/chinese/politics catalogs use official platform printed TOCs.',
  'Respect caveats: textbook mappings are draft; momoheal/studyhard is an AI-generated draft not reviewed by teachers (English grade 2 units are pending_spot_check); standards may have verbatim=false or confidence inferred; datasets may carry different licenses (CC BY-NC 4.0 for xiaoyang/studyhard, MIT for kidpilot catalog/alignment metadata).',
  'get_questions includes answers and explanations for grading by default; do not reveal them to a learner unless intended.',
].join(' ')

/** Build a fresh transport-agnostic MCP server sharing one loaded data store. */
export function createServer(store: DataStore): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions: SERVER_INSTRUCTIONS,
      logger: {
        debug: (...args: unknown[]) => console.error(...args),
        warn: (...args: unknown[]) => console.error(...args),
      },
    },
  )
  registerDatasetTools(server, store)
  registerTopicTools(server, store)
  registerPrerequisiteTools(server, store)
  registerTextbookTools(server, store)
  registerTextbookSourceTools(server, store)
  registerStudyTools(server, store)
  registerQuestionTools(server, store)
  registerAnswerTools(server, store)
  registerStandardTools(server, store)
  return server
}
