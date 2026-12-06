export const SUBJECTS = [
  'algebra', 'geometry', 'physics', 'chemistry', 'english', 'biology', 'geography',
  'cs', 'kz_history', 'world_history', 'russian', 'russian_lit', 'kazakh',
] as const;
export const ALL_SUBJECTS = [...SUBJECTS, 'other'] as const;
export const DIFFICULTIES = ['easy', 'medium', 'hard'] as const;
export const PRIORITIES = ['low', 'medium', 'high'] as const;
export const TASK_TYPES = ['homework', 'test', 'exam', 'project', 'revision', 'other'] as const;

export type Subject = (typeof ALL_SUBJECTS)[number];
export type Difficulty = (typeof DIFFICULTIES)[number];
export type Priority = (typeof PRIORITIES)[number];
export type TaskType = (typeof TASK_TYPES)[number];

export interface User {
  id: number; name: string; email: string; grade: number | null; language: 'ru' | 'en'; theme: 'dark' | 'light';
  avatar: string | null; timezone: string; sessionMinutes: number; breakMinutes: number;
  planGeneratedAt: string | null; scheduleSet: boolean; createdAt: string;
}

export interface Task {
  id: number; title: string; subject: Subject; description: string; deadline: string; durationMinutes: number;
  difficulty: Difficulty; priority: Priority; taskType: TaskType; smartOverride: Priority | null; completed: boolean;
  completedAt: string | null; isDemo: boolean; createdAt: string; updatedAt: string; plannedToday?: boolean;
  steps?: { total: number; done: number } | null;
}

export interface PlanSession {
  id: number; taskId: number | null; date: string; start: string; end: string; kind: 'study' | 'break';
  sessionType: string; subject: Subject | null; title: string | null; completed: boolean; isManual: boolean;
}

export interface Factor { key: string; points: number; params?: Record<string, string | number> }
export interface PriorityResult {
  taskId: number; score: number; level: Priority; autoLevel: Priority; manual: boolean; factors: Factor[]; reasons: Factor[];
  nextAction: string; hoursLeft: number; remainingMinutes: number; availableMinutes: number; atRisk: boolean;
}

export interface Attachment { id: number; name: string; mime: string; size: number; textChars: number }
export interface Message { id: number; role: 'user' | 'assistant'; content: string; attachments: Attachment[]; createdAt: string }
export interface Conversation { id: number; title: string; updatedAt: string }

export const SUBJECT_COLORS: Record<string, string> = {
  algebra: '#8B5CF6', geometry: '#A78BFA', physics: '#3B82F6', chemistry: '#06B6D4', english: '#EC4899',
  biology: '#22C55E', geography: '#14B8A6', cs: '#6366F1', kz_history: '#F59E0B', world_history: '#F97316',
  russian: '#E11D48', russian_lit: '#F43F5E', kazakh: '#0EA5E9', other: '#94A3B8',
};
