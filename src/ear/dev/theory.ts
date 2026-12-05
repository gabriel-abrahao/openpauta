import { ITEMS } from '../theory';
import { LEVELS } from '../levels';
import { createGenerator, describeQuestion } from '../generator';

(window.__ear as Record<string, unknown>).theory = { ITEMS, LEVELS, createGenerator, describeQuestion };
