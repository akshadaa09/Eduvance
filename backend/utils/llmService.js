/**
 * Secure Backend LLM Service for Eduvance SPMS
 * Supports Google Gemini API (via @google/genai SDK), OpenAI-compatible APIs, or Local Ollama.
 * API keys are strictly read from backend environment variables (.env)
 * and never exposed to frontend code.
 */
const { GoogleGenAI } = require('@google/genai');

const DEFAULT_FREE_GEMINI_MODELS = [
  'gemini-2.5-flash',
  'gemini-flash-latest',
  'gemma-4-26b-a4b-it',
  'gemma-4-31b-it'
];

async function detectActiveProvider() {
  if (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim()) {
    return {
      configured: true,
      provider: 'gemini',
      model: (process.env.GEMINI_MODEL && process.env.GEMINI_MODEL.trim()) || DEFAULT_FREE_GEMINI_MODELS[0]
    };
  }
  if (process.env.OPENAI_API_KEY && process.env.OPENAI_API_KEY.trim()) {
    return {
      configured: true,
      provider: 'openai',
      model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
      baseUrl: (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '')
    };
  }
  if (process.env.OLLAMA_BASE_URL && process.env.OLLAMA_BASE_URL.trim()) {
    return {
      configured: true,
      provider: 'ollama',
      model: process.env.OLLAMA_MODEL || 'llama3.1',
      baseUrl: process.env.OLLAMA_BASE_URL.replace(/\/$/, '')
    };
  }
  return {
    configured: false,
    provider: null,
    model: null,
    message: 'No AI/LLM provider is configured in .env. Set GEMINI_API_KEY (or OPENAI_API_KEY / OLLAMA_BASE_URL) on the backend to enable dynamic AI roadmap generation and mentoring.'
  };
}

function extractJsonBlock(rawText) {
  const trimmed = String(rawText || '').trim();
  // Strip optional markdown code fences
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
    }
    throw new Error('Model response did not contain valid JSON.');
  }
}

async function callLLM({ systemPrompt, userPrompt, expectJson = false }) {
  const cfg = await detectActiveProvider();
  if (!cfg.configured) {
    const err = new Error(cfg.message);
    err.status = 503;
    err.code = 'LLM_NOT_CONFIGURED';
    throw err;
  }

  if (cfg.provider === 'gemini') {
    const apiKey = process.env.GEMINI_API_KEY.trim();
    const ai = new GoogleGenAI({ apiKey });
    const baseModels = Array.from(new Set([cfg.model, ...DEFAULT_FREE_GEMINI_MODELS]));
    const modelsToTry = baseModels;
    let lastError = null;

    for (let i = 0; i < modelsToTry.length; i++) {
      const targetModel = modelsToTry[i];
      try {
        const genConfig = {
          systemInstruction: systemPrompt,
          temperature: 0.4,
          ...(expectJson ? { responseMimeType: 'application/json' } : {})
        };
        if (targetModel.startsWith('gemma-4')) {
          genConfig.thinkingConfig = { thinkingLevel: 'MINIMAL' };
        }

        const response = await ai.models.generateContent({
          model: targetModel,
          contents: userPrompt,
          config: genConfig
        });
        const text = response?.text || '';
        return expectJson ? extractJsonBlock(text) : text;
      } catch (sdkErr) {
        let parsedMsg = sdkErr?.message || 'Gemini API request failed.';
        let statusCode = Number(sdkErr?.status || sdkErr?.code) || 502;
        try {
          const parsed = JSON.parse(parsedMsg);
          if (parsed?.error?.message) parsedMsg = parsed.error.message;
          if (parsed?.error?.code) statusCode = Number(parsed.error.code) || statusCode;
        } catch {
          // Keep original message if not JSON-wrapped
        }

        const normStatus = statusCode >= 400 && statusCode < 600 ? statusCode : 502;
        const err = new Error(parsedMsg);
        err.status = normStatus;
        err.code = normStatus === 403 ? 'GEMINI_API_ACCESS_DENIED' : 'GEMINI_API_ERROR';
        lastError = err;

        // Retry across fallback models on transient 503/429 or model availability 403/404
        const hasNext = i < modelsToTry.length - 1;
        if (hasNext && (normStatus === 503 || normStatus === 429 || normStatus === 403 || normStatus === 404)) {
          await new Promise(r => setTimeout(r, 400));
          continue;
        }
        throw err;
      }
    }

    throw lastError || new Error('Gemini API request failed.');
  }

  if (cfg.provider === 'openai') {
    const apiKey = process.env.OPENAI_API_KEY.trim();
    const url = `${cfg.baseUrl}/chat/completions`;
    const body = {
      model: cfg.model,
      temperature: 0.4,
      ...(expectJson ? { response_format: { type: 'json_object' } } : {}),
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ]
    };

    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify(body)
    });
    const data = await resp.json();
    if (!resp.ok) {
      throw new Error(data.error?.message || `OpenAI API returned HTTP ${resp.status}`);
    }
    const text = data.choices?.[0]?.message?.content || '';
    return expectJson ? extractJsonBlock(text) : text;
  }

  if (cfg.provider === 'ollama') {
    const url = `${cfg.baseUrl}/api/chat`;
    const body = {
      model: cfg.model,
      stream: false,
      ...(expectJson ? { format: 'json' } : {}),
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ]
    };
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await resp.json();
    if (!resp.ok) {
      throw new Error(data.error || `Ollama returned HTTP ${resp.status}`);
    }
    const text = data.message?.content || '';
    return expectJson ? extractJsonBlock(text) : text;
  }

  throw new Error('Unsupported LLM provider.');
}

function normalizeRoadmapPayload(raw) {
  const src = Array.isArray(raw)
    ? { phases: raw }
    : (raw && raw.roadmap && Array.isArray(raw.roadmap.phases) ? raw.roadmap : (raw || {}));

  const rawPhases = Array.isArray(src.phases)
    ? src.phases
    : (Array.isArray(src.milestones) ? src.milestones : []);

  const phases = rawPhases.map((p, pIdx) => {
    const rawTasks = Array.isArray(p.tasks) ? p.tasks : [];
    const tasks = rawTasks.map(t => ({
      day_number: parseInt(t.day_number, 10) || 1,
      title: String(t.title || 'Study Task').trim(),
      task_type: String(t.task_type || 'Concept'),
      importance_level: String(t.importance_level || 'Core'),
      duration_minutes: Math.max(10, parseInt(t.duration_minutes, 10) || 45),
      why_included: String(t.why_included || ''),
      notes: String(t.notes || '')
    }));
    return {
      phase_number: parseInt(p.phase_number, 10) || (pIdx + 1),
      title: String(p.title || `Phase ${pIdx + 1}`).trim(),
      description: String(p.description || ''),
      milestone_summary: String(p.milestone_summary || ''),
      estimated_hours: parseFloat(p.estimated_hours) || 2,
      tasks
    };
  });

  let needsClarification = false;
  if (typeof src.needs_clarification === 'boolean') {
    needsClarification = src.needs_clarification && phases.length === 0;
  }

  let deadlineRealistic = true;
  if (typeof src.deadline_realistic === 'boolean') {
    deadlineRealistic = src.deadline_realistic;
  } else if (typeof src.deadline_realistic === 'string') {
    deadlineRealistic = !/^\s*(no|false|unrealistic)/i.test(src.deadline_realistic);
  }

  return {
    needs_clarification: needsClarification,
    clarifying_questions: Array.isArray(src.clarifying_questions) ? src.clarifying_questions : [],
    deadline_realistic: deadlineRealistic,
    deadline_assessment: String(src.deadline_assessment || ''),
    suggested_duration_days: Number(src.suggested_duration_days) || null,
    suggested_daily_hours: Number(src.suggested_daily_hours) || null,
    goal_summary: String(src.goal_summary || ''),
    prerequisites: Array.isArray(src.prerequisites) ? src.prerequisites : [],
    recommendations: Array.isArray(src.recommendations) ? src.recommendations : [],
    phases
  };
}

async function generateRoadmapWithLLM(context) {
  const systemPrompt = `You are an expert personalized learning mentor inside Eduvance SPMS.
Your job is to understand any student learning goal (programming, technical skills, academic exam prep, interview prep, project development, communication skills, certification, or custom goal) and design a genuinely tailored, structured, day-by-day learning roadmap.

Rules:
1. Respect the student's current knowledge level (Beginner, Intermediate, Advanced), available daily hours, and duration/deadline.
2. If the goal is too vague to build a meaningful roadmap (for example just "study" or "help" with no subject/skill), set "needs_clarification": true and return 2-3 concise "clarifying_questions".
3. Evaluate if the selected duration and daily hours are realistic for the requested scope. If unrealistic (e.g., mastering full-stack + DSA in 3 days at 1 hr/day), set "deadline_realistic": false, explain honestly in "deadline_assessment", provide "suggested_duration_days" and "suggested_daily_hours", AND still build the most practical scoped milestone roadmap for their timeframe.
4. Break the goal into logical learning phases (2 to 6 phases), each with clear milestones and daily tasks arranged in proper prerequisite order.
5. Include hands-on practice, coding/practical exercises, mini-projects, revision blocks, and assessment checkpoints where appropriate.
6. Highlight critical/important topics ("importance_level": "Critical" | "Core" | "Practice" | "Checkpoint") and explain "why_included" for every task.
7. Ensure daily task minutes roughly fit within the student's daily_study_hours * 60.
8. If academic context (MST syllabus, weak subjects, upcoming exams, pending assignments, attendance pressure) is provided and relevant to the goal or balancing workload, integrate helpful recommendations without fabricating any scores or attendance numbers.
9. Respond ONLY with valid JSON matching this exact schema:
{
  "needs_clarification": false,
  "clarifying_questions": [],
  "deadline_realistic": true,
  "deadline_assessment": "string explaining feasibility",
  "suggested_duration_days": number,
  "suggested_daily_hours": number,
  "goal_summary": "concise overview of the learning journey",
  "prerequisites": ["string"],
  "recommendations": ["string"],
  "phases": [
    {
      "phase_number": 1,
      "title": "Phase Title",
      "description": "What this phase builds",
      "milestone_summary": "Concrete milestone achieved at end of phase",
      "estimated_hours": 6.5,
      "tasks": [
        {
          "day_number": 1,
          "title": "Specific actionable task title",
          "task_type": "Concept | Practice | Coding Exercise | Mini-Project | Revision | Assessment Checkpoint",
          "importance_level": "Critical | Core | Practice | Checkpoint",
          "duration_minutes": 45,
          "why_included": "Why this topic matters and how it builds toward the goal",
          "notes": "Concrete exercise, sub-topics, or practice deliverable"
        }
      ]
    }
  ]
}`;

  const userPrompt = `Student Learning Goal Request:
${JSON.stringify(context.goalInput, null, 2)}

Verified Student Academic & Workload Context (from MySQL; do not invent missing items):
${JSON.stringify(context.academicContext, null, 2)}`;

  const rawResult = await callLLM({ systemPrompt, userPrompt, expectJson: true });
  return normalizeRoadmapPayload(rawResult);
}

async function reviseRoadmapWithLLM(context) {
  const systemPrompt = `You are an adaptive learning mentor inside Eduvance SPMS.
Revise the remaining pending portion of a student's learning roadmap based on their updated constraints (new daily hours, new deadline/duration, completed progress, missed tasks, or feedback).
Do NOT discard completed tasks; only reorganize/adapt the remaining phases and tasks from Day 1 of the remaining horizon.
Respond ONLY with valid JSON using the exact same roadmap JSON schema as generation (with "deadline_realistic", "deadline_assessment", "suggested_duration_days", "suggested_daily_hours", "goal_summary", "recommendations", and "phases").`;

  const userPrompt = `Current Goal & Updated Constraints:
${JSON.stringify(context.goal, null, 2)}

Completed Tasks Already Done (preserve progress):
${JSON.stringify(context.completedTasks, null, 2)}

Current Pending Tasks:
${JSON.stringify(context.pendingTasks, null, 2)}

Revision Request / Reason:
${context.revisionReason || 'Adjust schedule to updated time and deadline'}

Verified Academic Context:
${JSON.stringify(context.academicContext, null, 2)}`;

  const rawResult = await callLLM({ systemPrompt, userPrompt, expectJson: true });
  return normalizeRoadmapPayload(rawResult);
}

async function askMentorWithLLM(context) {
  const systemPrompt = `You are a supportive, clear, and practical AI Learning Mentor inside Eduvance SPMS.
You are assisting a student inside their active learning roadmap.
Keep explanations beginner-friendly yet technically accurate. Use concrete examples, step-by-step practice questions, short quizzes (with answers hidden at the bottom or clearly separated), mini-project ideas, or alternative analogies when the student is struggling.
Do not invent fake marks or fake attendance data; rely strictly on the provided goal, task, and verified academic context.`;

  const userPrompt = `Active Learning Goal:
${JSON.stringify(context.goal, null, 2)}

Selected Roadmap Task (if any):
${JSON.stringify(context.task || null, null, 2)}

Recent Mentor History:
${JSON.stringify(context.recentHistory || [], null, 2)}

Verified Academic Context:
${JSON.stringify(context.academicContext, null, 2)}

Student Question / Action (${context.promptType}):
${context.userMessage}`;

  return await callLLM({ systemPrompt, userPrompt, expectJson: false });
}

module.exports = {
  detectActiveProvider,
  generateRoadmapWithLLM,
  reviseRoadmapWithLLM,
  askMentorWithLLM
};
