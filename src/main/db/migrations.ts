// Ordered, append-only migrations. Each runs once inside a transaction.
// FTS5 virtual tables are SQLite-specific; the repository layer hides them so a
// PostgreSQL port can swap in tsvector indexes without touching callers.
import { m0001 } from './migrations/0001_initial'
import { m0002 } from './migrations/0002_jarvis_2_0'
import { m0003 } from './migrations/0003_semantic_memory'
import { m0004 } from './migrations/0004_account_sync'
import { m0005 } from './migrations/0005_core_intelligence'
import { m0006 } from './migrations/0006_visual_lessons'
import { m0007 } from './migrations/0007_jobs'
import { m0008 } from './migrations/0008_memory_provenance'
import { m0009 } from './migrations/0009_finance'
import { m0010 } from './migrations/0010_branches'
import { m0011 } from './migrations/0011_plugins'
import { m0012 } from './migrations/0012_quote_precision_personality'
import { m0013 } from './migrations/0013_archive'
import { m0014 } from './migrations/0014_studio'
import { m0015 } from './migrations/0015_documents'
import { m0016 } from './migrations/0016_performance'
import { m0017 } from './migrations/0017_performance_forecasting'
import { m0018 } from './migrations/0018_chess_academy'
import { m0019 } from './migrations/0019_scientific_intelligence'
import { m0020 } from './migrations/0020_tools'
import { m0021 } from './migrations/0021_web_intelligence'
import { m0022 } from './migrations/0022_looks'
import { m0023 } from './migrations/0023_engineering_strategy_autonomy'
import { m0024 } from './migrations/0024_durable_approvals'
import { m0025 } from './migrations/0025_memory_recall_indexes'
import { m0026 } from './migrations/0026_conversation_origin'
import { m0027 } from './migrations/0027_tickr'
import { m0028 } from './migrations/0028_quote_identity'

/** Ordered and append-only: add a new file in ./migrations and list it here. Never edit a shipped migration. */
export const migrations = [m0001, m0002, m0003, m0004, m0005, m0006, m0007, m0008, m0009, m0010, m0011, m0012, m0013, m0014, m0015, m0016, m0017, m0018, m0019, m0020, m0021, m0022, m0023, m0024, m0025, m0026, m0027, m0028]
