import assert from 'node:assert/strict';
import test from 'node:test';
import { findBannedCopy } from './check-user-copy.mjs';

const count = (source) => findBannedCopy('x.tsx', source).length;

test('flags rendered text, copy attributes and label-like properties', () => {
  assert.equal(count('<button>Improve with AI</button>'), 1);
  assert.equal(count('<p>{ok ? "AI is ready" : "Wait"}</p>'), 1);
  assert.equal(count('<input placeholder="Ask the AI" />'), 1);
  assert.equal(count('<p>{`AI video ${name}`}</p>'), 1);
  assert.equal(count('const tab = { label: "AI Tools" }'), 1);
  assert.equal(count('toast.error("AI request failed")'), 1);
  assert.equal(count('<p>Artificial intelligence</p>'), 1);
});

test('ignores code, prompts, logs and words that only contain the letters', () => {
  assert.equal(count('const prompt = "You are an AI assistant"'), 0);
  assert.equal(count('logger.warn("AI verification failed")'), 0);
  assert.equal(count('<div data-testid="AI" className="AI" />'), 0);
  assert.equal(count('<p>EMAIL PAID AIR</p>'), 0);
  assert.equal(count('import { AIService } from "@/services/AI"'), 0);
});
