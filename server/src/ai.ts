import { config } from './config.js';
import type {
  AskResponse,
  BallRecord,
  InningsState,
  InningsSummary,
  MatchScorecard,
} from './types.js';

interface LlmProvider {
  name: 'gemini' | 'groq' | 'openrouter';
  generate: (systemPrompt: string, userPrompt: string, maxTokens?: number) => Promise<string>;
}

function getActiveLlm(): LlmProvider | null {
  if (config.geminiApiKey) {
    return {
      name: 'gemini',
      async generate(systemPrompt, userPrompt, maxTokens = 220) {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.geminiModel)}:generateContent?key=${encodeURIComponent(config.geminiApiKey)}`;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3800);
        try {
          const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemPrompt }] },
              contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
              generationConfig: {
                temperature: 0.25,
                maxOutputTokens: maxTokens,
              },
            }),
          });
          if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
          const data = (await res.json()) as {
            candidates?: { content?: { parts?: { text?: string }[] } }[];
          };
          const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
          if (!text) throw new Error('Empty Gemini response');
          return text;
        } finally {
          clearTimeout(timer);
        }
      },
    };
  }

  if (config.groqApiKey || config.openrouterApiKey) {
    const isGroq = Boolean(config.groqApiKey);
    const apiKey = isGroq ? config.groqApiKey : config.openrouterApiKey;
    const endpoint = isGroq
      ? 'https://api.groq.com/openai/v1/chat/completions'
      : 'https://openrouter.ai/api/v1/chat/completions';
    const model = isGroq ? config.groqModel : config.openrouterModel;

    return {
      name: isGroq ? 'groq' : 'openrouter',
      async generate(systemPrompt, userPrompt, maxTokens = 220) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3800);
        try {
          const res = await fetch(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${apiKey}`,
            },
            signal: controller.signal,
            body: JSON.stringify({
              model,
              messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userPrompt },
              ],
              temperature: 0.25,
              max_tokens: maxTokens,
            }),
          });
          if (!res.ok) throw new Error(`${isGroq ? 'Groq' : 'OpenRouter'} HTTP ${res.status}`);
          const data = (await res.json()) as {
            choices?: { message?: { content?: string } }[];
          };
          const text = data.choices?.[0]?.message?.content?.trim();
          if (!text) throw new Error('Empty LLM response');
          return text;
        } finally {
          clearTimeout(timer);
        }
      },
    };
  }

  return null;
}

export function getAiProviderStatus(): { configured: boolean; provider: string } {
  const llm = getActiveLlm();
  return llm
    ? { configured: true, provider: llm.name }
    : { configured: false, provider: 'grounded-fallback' };
}

// =============================================================================
// 1. Numeric Grounding Verifier
// =============================================================================

function collectNumbers(value: unknown, out: Set<string>): void {
  if (value === null || value === undefined) return;
  if (typeof value === 'number' && Number.isFinite(value)) {
    out.add(String(value));
    out.add(String(Math.floor(value)));
    out.add(value.toFixed(1));
    out.add(value.toFixed(2));
    return;
  }
  if (typeof value === 'string') {
    const matches = value.match(/\d+(?:\.\d+)?/g);
    if (matches) {
      for (const m of matches) {
        out.add(m);
        const num = Number(m);
        if (Number.isFinite(num)) {
          out.add(String(num));
        }
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectNumbers(item, out);
    return;
  }
  if (typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) {
      collectNumbers(v, out);
    }
  }
}

export function verifyNumbersInFacts(text: string, factsObject: unknown): boolean {
  const allowed = new Set<string>(['0', '1', '2', '3', '4', '6']);
  collectNumbers(factsObject, allowed);

  const tokens = text.match(/\d+(?:\.\d+)?/g);
  if (!tokens) return true;

  for (const token of tokens) {
    const normalized = String(Number(token));
    if (!allowed.has(token) && !allowed.has(normalized)) {
      return false;
    }
  }
  return true;
}

// =============================================================================
// 2. Per-Ball AI Commentary (Non-Blocking & Grounded)
// =============================================================================

export function generateFallbackCommentary(ball: BallRecord): string {
  const scoreStr = `${ball.scoreAfter.runs}/${ball.scoreAfter.wickets} (${ball.scoreAfter.overs})`;

  if (ball.isWicket) {
    const out = ball.dismissedBatter || ball.striker;
    if (ball.wicketType === 'bowled') {
      return `OUT! ${ball.bowler} shatters the stumps to remove ${out}! ${ball.battingTeam} ${scoreStr}.`;
    }
    if (ball.wicketType === 'caught') {
      const fld = ball.fielder ? ` by ${ball.fielder}` : '';
      return `WICKET! ${out} skies it off ${ball.bowler} and is taken${fld}. ${ball.battingTeam} ${scoreStr}.`;
    }
    if (ball.wicketType === 'lbw') {
      return `LBW! ${ball.bowler} traps ${out} right in front of the stumps. ${ball.battingTeam} ${scoreStr}.`;
    }
    if (ball.wicketType === 'stumped') {
      return `STUMPED! ${out} is caught out of the crease off ${ball.bowler}. ${ball.battingTeam} ${scoreStr}.`;
    }
    return `RUN OUT! Mix-up costs ${out} a wicket${ball.fielder ? ` via ${ball.fielder}` : ''}. ${ball.battingTeam} ${scoreStr}.`;
  }

  if (ball.extraType === 'wide') {
    return `${ball.bowler} strays wide (+${ball.extraRuns} extra). ${ball.battingTeam} ${scoreStr}.`;
  }

  if (ball.extraType === 'noball') {
    if (ball.batsmanRuns >= 4) {
      return `NO BALL hammered for ${ball.batsmanRuns} by ${ball.striker}! ${ball.totalRuns} off the free hit setup. ${scoreStr}.`;
    }
    return `Overstep no ball by ${ball.bowler} (+${ball.totalRuns}). ${ball.striker} stays on strike. ${scoreStr}.`;
  }

  if (ball.extraType === 'bye' || ball.extraType === 'legbye') {
    const label = ball.extraType === 'legbye' ? 'leg bye' : 'bye';
    return `${ball.extraRuns} ${label}${ball.extraRuns > 1 ? 's sneak' : ' sneaks'} through off ${ball.bowler}. ${ball.battingTeam} ${scoreStr}.`;
  }

  if (ball.batsmanRuns === 6) {
    return `SIX! ${ball.striker} sends ${ball.bowler} soaring — ${ball.shotTag.toLowerCase()}! ${scoreStr}.`;
  }
  if (ball.batsmanRuns === 4) {
    return `FOUR! ${ball.shotTag} by ${ball.striker} off ${ball.bowler}. ${scoreStr}.`;
  }
  if (ball.batsmanRuns === 0) {
    return `Dot ball from ${ball.bowler} to ${ball.striker} — ${ball.shotTag.toLowerCase()}. ${scoreStr}.`;
  }
  if (ball.batsmanRuns === 1) {
    return `${ball.striker} takes a single off ${ball.bowler} (${ball.shotTag.toLowerCase()}). ${scoreStr}.`;
  }
  return `${ball.striker} picks up ${ball.batsmanRuns} runs off ${ball.bowler} — ${ball.shotTag.toLowerCase()}. ${scoreStr}.`;
}

export async function generateBallCommentary(ball: BallRecord): Promise<{
  commentary: string;
  source: 'llm' | 'grounded-fallback';
}> {
  const llm = getActiveLlm();
  if (!llm) {
    return {
      commentary: generateFallbackCommentary(ball),
      source: 'grounded-fallback',
    };
  }

  const factPacket = {
    overLabel: ball.overLabel,
    battingTeam: ball.battingTeam,
    bowler: ball.bowler,
    striker: ball.striker,
    batsmanRuns: ball.batsmanRuns,
    extraType: ball.extraType,
    extraRuns: ball.extraRuns,
    totalRuns: ball.totalRuns,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    dismissedBatter: ball.dismissedBatter,
    fielder: ball.fielder,
    shotTag: ball.shotTag,
    scoreAfter: ball.scoreAfter,
  };

  try {
    const line = await llm.generate(
      'You are an energetic live T20 cricket commentator. Write EXACTLY one crisp sentence (max 22 words) describing ONLY the ball data JSON provided. Never invent players, numbers, speeds, distances, or prior events.',
      `Ball data: ${JSON.stringify(factPacket)}`,
      80,
    );
    const cleaned = line.replace(/^["']|["']$/g, '').replace(/\s+/g, ' ').trim();
    if (!cleaned || !verifyNumbersInFacts(cleaned, factPacket)) {
      return {
        commentary: generateFallbackCommentary(ball),
        source: 'grounded-fallback',
      };
    }
    return { commentary: cleaned, source: 'llm' };
  } catch {
    return {
      commentary: generateFallbackCommentary(ball),
      source: 'grounded-fallback',
    };
  }
}

// =============================================================================
// 3. Fan Chat AI Moderation (HTTP 422 on Abuse)
// =============================================================================

const ABUSE_PATTERNS: { pattern: RegExp; reason: string }[] = [
  {
    pattern: /\b(f+[\W_]*u+[\W_]*c+[\W_]*k+|sh+[\W_]*i+[\W_]*t+|b+[\W_]*i+[\W_]*t+[\W_]*c+[\W_]*h+|a+[\W_]*s+[\W_]*s+[\W_]*h+[\W_]*o+[\W_]*l+[\W_]*e+|m+[\W_]*o+[\W_]*t+[\W_]*h+[\W_]*e+[\W_]*r+[\W_]*f+|c+[\W_]*u+[\W_]*n+[\W_]*t+|d+[\W_]*i+[\W_]*c+[\W_]*k+[\W_]*h+[\W_]*e+[\W_]*a+[\W_]*d+|b+[\W_]*a+[\W_]*s+[\W_]*t+[\W_]*a+[\W_]*r+[\W_]*d+)\b/i,
    reason: 'Profanity or abusive language is not allowed in fan chat.',
  },
  {
    pattern: /\b(i+d+i+o+t+|m+o+r+o+n+|st+u+p+i+d+\s+(?:fan|umpire|player|team|guy|loser)|loser|scumbag|trash\s+human|go\s+die|kill\s+yourself|kys|hate\s+you|shut\s+the\s+hell\s+up)\b/i,
    reason: 'Personal attacks or harassment are blocked in fan chat.',
  },
  {
    pattern: /\b(madarchod|bhenchod|chutiya|bhosdike|harami|kamina|gandu|randi|mc|bc)\b/i,
    reason: 'Abusive language is not allowed in fan chat.',
  },
  {
    pattern: /\b(nigger|nigga|faggot|retard|spic|kike|chink)\b/i,
    reason: 'Hate speech and slurs are strictly prohibited.',
  },
  {
    pattern: /\b(free\s+crypto|telegram\s+link|whatsapp\s+number|betting\s+tips|fixed\s+match\s+call|dm\s+for\s+money)\b/i,
    reason: 'Spam or scam promotions are blocked.',
  },
];

export async function moderateChatMessage(text: string): Promise<{
  allowed: boolean;
  reason?: string;
  source: 'rules' | 'llm';
}> {
  const normalized = text.trim();

  // Layer 1: Deterministic fast guard
  for (const rule of ABUSE_PATTERNS) {
    if (rule.pattern.test(normalized)) {
      return { allowed: false, reason: rule.reason, source: 'rules' };
    }
  }

  // Layer 2: Optional LLM moderation for nuanced toxicity/abuse
  const llm = getActiveLlm();
  if (llm) {
    try {
      const raw = await llm.generate(
        'You are a cricket live-chat moderator. Friendly banter ("what a six!", "bumrah is fire", "crushed that shot", "robbed!", "choked") IS ALLOWED. Block ONLY hate speech, harassment, slurs, profanity, threats, or spam/scams. Reply strictly with JSON: {"allowed": true|false, "reason": "short reason"}',
        `Chat message: ${JSON.stringify(normalized)}`,
        60,
      );
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]) as { allowed?: boolean; reason?: string };
        if (parsed.allowed === false) {
          return {
            allowed: false,
            reason: parsed.reason || 'Message flagged as inappropriate by AI moderation.',
            source: 'llm',
          };
        }
      }
    } catch {
      // Fail open to rules-only if LLM call times out so chat stays responsive
    }
  }

  return { allowed: true, source: 'rules' };
}

// =============================================================================
// 4. "Ask the Match" — Grounded Data Q&A with Strict Anti-Hallucination Guards
// =============================================================================

interface MatchFacts {
  title: string;
  venue: string;
  status: string;
  currentInnings: number;
  maxOvers: number;
  score: string;
  runs: number;
  wickets: number;
  overs: string;
  runRate: number;
  target: number | null;
  requiredRuns: number | null;
  ballsRemaining: number | null;
  requiredRunRate: number | null;
  result: string | null;
  battingTeam: string;
  bowlingTeam: string;
  extras: MatchScorecard['extras'];
  partnership: { runs: number; balls: number };
  topScorers: { name: string; team: string; runs: number; balls: number; fours: number; sixes: number; strikeRate: number; status: string }[];
  topBowlers: { name: string; team: string; wickets: number; runs: number; overs: string; economy: number }[];
  mostSixes: { name: string; sixes: number }[];
  mostFours: { name: string; fours: number }[];
  overSummaries: { innings: number; over: number; runs: number; wickets: number; legalBalls: number }[];
  fallOfWickets: { innings: number; wicketNumber: number; runs: number; overs: string; batter: string; dismissalText: string }[];
  lastBall: {
    overLabel: string;
    bowler: string;
    striker: string;
    totalRuns: number;
    extraType: string;
    isWicket: boolean;
    commentary: string | null;
  } | null;
  innings1Summary: { team: string; runs: number; wickets: number; overs: string; runRate: number } | null;
  innings2Summary: { team: string; runs: number; wickets: number; overs: string; runRate: number } | null;
  totalBallsRecorded: number;
}

function buildMatchFacts(scorecard: MatchScorecard, cycleBalls: BallRecord[]): MatchFacts {
  const allBatters: MatchFacts['topScorers'] = [];
  const allBowlers: MatchFacts['topBowlers'] = [];
  const allFow: MatchFacts['fallOfWickets'] = [];
  const overSummaries: MatchFacts['overSummaries'] = [];

  const pushInnings = (inn: InningsState | null) => {
    if (!inn) return;
    for (const b of inn.battingCard) {
      if (b.balls > 0 || b.runs > 0 || b.isOut) {
        allBatters.push({
          name: b.name,
          team: inn.battingTeam.name,
          runs: b.runs,
          balls: b.balls,
          fours: b.fours,
          sixes: b.sixes,
          strikeRate: b.strikeRate,
          status: b.isOut ? b.dismissalText : 'not out',
        });
      }
    }
    for (const bw of inn.bowlingCard) {
      if (bw.legalBalls > 0 || bw.wides > 0 || bw.noballs > 0) {
        allBowlers.push({
          name: bw.name,
          team: inn.bowlingTeam.name,
          wickets: bw.wickets,
          runs: bw.runs,
          overs: bw.overs,
          economy: bw.economy,
        });
      }
    }
    for (const f of inn.fallOfWickets) {
      allFow.push({ innings: inn.innings, ...f });
    }
    for (const o of inn.overTotals) {
      overSummaries.push({
        innings: inn.innings,
        over: o.over,
        runs: o.runs,
        wickets: o.wickets,
        legalBalls: o.legalBalls,
      });
    }
  };

  pushInnings(scorecard.innings1);
  pushInnings(scorecard.innings2);

  allBatters.sort((a, b) => b.runs - a.runs || a.balls - b.balls);
  allBowlers.sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);

  const mostSixes = [...allBatters]
    .filter((b) => b.sixes > 0)
    .sort((a, b) => b.sixes - a.sixes || b.runs - a.runs)
    .slice(0, 3)
    .map((b) => ({ name: b.name, sixes: b.sixes }));

  const mostFours = [...allBatters]
    .filter((b) => b.fours > 0)
    .sort((a, b) => b.fours - a.fours || b.runs - a.runs)
    .slice(0, 3)
    .map((b) => ({ name: b.name, fours: b.fours }));

  const sortedBalls = [...cycleBalls].sort((a, b) => b.seq - a.seq);
  const last = sortedBalls[0] ?? null;

  return {
    title: scorecard.title,
    venue: scorecard.venue,
    status: scorecard.status,
    currentInnings: scorecard.currentInnings,
    maxOvers: scorecard.maxOvers,
    score: `${scorecard.runs}/${scorecard.wickets}`,
    runs: scorecard.runs,
    wickets: scorecard.wickets,
    overs: scorecard.overs,
    runRate: scorecard.runRate,
    target: scorecard.target,
    requiredRuns: scorecard.requiredRuns,
    ballsRemaining: scorecard.ballsRemaining,
    requiredRunRate: scorecard.requiredRunRate,
    result: scorecard.result,
    battingTeam: scorecard.battingTeam.name,
    bowlingTeam: scorecard.bowlingTeam.name,
    extras: scorecard.extras,
    partnership: scorecard.partnership,
    topScorers: allBatters,
    topBowlers: allBowlers,
    mostSixes,
    mostFours,
    overSummaries,
    fallOfWickets: allFow,
    lastBall: last
      ? {
          overLabel: last.overLabel,
          bowler: last.bowler,
          striker: last.striker,
          totalRuns: last.totalRuns,
          extraType: last.extraType,
          isWicket: last.isWicket,
          commentary: last.commentary,
        }
      : null,
    innings1Summary: {
      team: scorecard.innings1.battingTeam.name,
      runs: scorecard.innings1.runs,
      wickets: scorecard.innings1.wickets,
      overs: scorecard.innings1.overs,
      runRate: scorecard.innings1.runRate,
    },
    innings2Summary: scorecard.innings2
      ? {
          team: scorecard.innings2.battingTeam.name,
          runs: scorecard.innings2.runs,
          wickets: scorecard.innings2.wickets,
          overs: scorecard.innings2.overs,
          runRate: scorecard.innings2.runRate,
        }
      : null,
    totalBallsRecorded: cycleBalls.length,
  };
}

const OUT_OF_SCOPE_PATTERNS = [
  /\b(weather|rain|temperature|humidity|forecast|wind|cloud)\b/i,
  /\b(salary|net\s+worth|income|contract\s+price|auction\s+price|wife|girlfriend|birthday|age|height|weight|hometown)\b/i,
  /\b(who\s+will\s+win|predict|prediction|odds|betting|dream11|fantasy|world\s+cup|next\s+match|next\s+year|2027|2028)\b/i,
  /\b(umpire|referee|coach|owner|capacity|ticket|parking|tv\s+channel|stream|broadcast)\b/i,
  /\b(career\s+runs|test\s+matches|odi\s+stats|all[- ]time|head[- ]to[- ]head|last\s+season|last\s+year|history)\b/i,
  /\b(ball\s+speed|km\/h|mph|rpm|spin\s+rate|pitch\s+moisture|wagon\s+wheel|drs|ultraedge|snicko|hawkeye|exit\s+velocity|distance\s+of\s+six)\b/i,
  /\b(capital\s+of|president|prime\s+minister|stock|bitcoin|recipe|movie|code|python|javascript)\b/i,
];

function deterministicAnswer(question: string, facts: MatchFacts, scorecard: MatchScorecard): AskResponse | null {
  const q = question.toLowerCase().trim();

  // Check if any player name from the match is mentioned directly
  const matchedBatter = facts.topScorers.find((b) => {
    const surname = b.name.split(' ').slice(-1)[0].toLowerCase();
    return surname.length >= 4 && q.includes(surname);
  });
  const matchedBowler = facts.topBowlers.find((bw) => {
    const surname = bw.name.split(' ').slice(-1)[0].toLowerCase();
    return surname.length >= 4 && q.includes(surname);
  });

  if (/\b(top\s*scorer|highest\s*scorer|most\s*runs|leading\s*scorer|who\s+scored\s+most|best\s+batter|best\s+batsman)\b/.test(q)) {
    if (facts.topScorers.length === 0) {
      return {
        answer: 'No deliveries have been bowled yet, so there is no top scorer in the stored match data.',
        grounded: true,
        refused: false,
        source: 'deterministic-facts',
        factsUsed: ['totalBallsRecorded: 0'],
        matchSeq: scorecard.lastSeq,
      };
    }
    const top = facts.topScorers[0];
    const runner = facts.topScorers[1];
    const extra = runner ? ` Next highest is ${runner.name} with ${runner.runs} (${runner.balls} balls).` : '';
    return {
      answer: `${top.name} (${top.team}) is the top scorer with ${top.runs} runs off ${top.balls} balls (${top.fours} fours, ${top.sixes} sixes, SR ${top.strikeRate}, ${top.status}).${extra}`,
      grounded: true,
      refused: false,
      source: 'deterministic-facts',
      factsUsed: [`topScorer: ${top.name} ${top.runs}(${top.balls})`],
      matchSeq: scorecard.lastSeq,
    };
  }

  if (/\b(top\s*wicket|most\s*wickets|leading\s*wicket|best\s*bowler|purple\s*cap|highest\s*wicket)\b/.test(q)) {
    if (facts.topBowlers.length === 0) {
      return {
        answer: 'No overs have been bowled yet, so there is no leading wicket-taker yet.',
        grounded: true,
        refused: false,
        source: 'deterministic-facts',
        factsUsed: ['totalBallsRecorded: 0'],
        matchSeq: scorecard.lastSeq,
      };
    }
    const top = facts.topBowlers[0];
    if (top.wickets === 0) {
      return {
        answer: `No wickets have fallen yet. ${top.name} (${top.team}) has the most economical start with 0/${top.runs} in ${top.overs} overs (econ ${top.economy}).`,
        grounded: true,
        refused: false,
        source: 'deterministic-facts',
        factsUsed: [`bestBowler: ${top.name} 0/${top.runs} (${top.overs})`],
        matchSeq: scorecard.lastSeq,
      };
    }
    return {
      answer: `${top.name} (${top.team}) leads the bowling with ${top.wickets} wicket${top.wickets === 1 ? '' : 's'} for ${top.runs} runs in ${top.overs} overs (economy ${top.economy}).`,
      grounded: true,
      refused: false,
      source: 'deterministic-facts',
      factsUsed: [`topBowler: ${top.name} ${top.wickets}/${top.runs} (${top.overs})`],
      matchSeq: scorecard.lastSeq,
    };
  }

  if (/\b(most\s*six|maximum\s*six|biggest\s*hitter|who\s+hit.*six|how\s+many\s+six)\b/.test(q)) {
    if (facts.mostSixes.length === 0) {
      return {
        answer: 'No sixes have been hit so far in this match cycle.',
        grounded: true,
        refused: false,
        source: 'deterministic-facts',
        factsUsed: ['mostSixes: []'],
        matchSeq: scorecard.lastSeq,
      };
    }
    const totalSixes = facts.topScorers.reduce((sum, b) => sum + b.sixes, 0);
    const leader = facts.mostSixes[0];
    return {
      answer: `${leader.name} has hit the most sixes with ${leader.sixes}. Total sixes across the match so far: ${totalSixes}.`,
      grounded: true,
      refused: false,
      source: 'deterministic-facts',
      factsUsed: [`mostSixes: ${leader.name} (${leader.sixes})`, `totalSixes: ${totalSixes}`],
      matchSeq: scorecard.lastSeq,
    };
  }

  if (/\b(most\s*four|how\s+many\s+four|boundar)\b/.test(q)) {
    if (facts.mostFours.length === 0) {
      return {
        answer: 'No fours have been recorded yet in this match cycle.',
        grounded: true,
        refused: false,
        source: 'deterministic-facts',
        factsUsed: ['mostFours: []'],
        matchSeq: scorecard.lastSeq,
      };
    }
    const totalFours = facts.topScorers.reduce((sum, b) => sum + b.fours, 0);
    const leader = facts.mostFours[0];
    return {
      answer: `${leader.name} leads with ${leader.fours} four${leader.fours === 1 ? '' : 's'}. Total fours in the match so far: ${totalFours}.`,
      grounded: true,
      refused: false,
      source: 'deterministic-facts',
      factsUsed: [`mostFours: ${leader.name} (${leader.fours})`, `totalFours: ${totalFours}`],
      matchSeq: scorecard.lastSeq,
    };
  }

  if (/\b(extra|wide|no\s*ball|noball|bye|legbye)\b/.test(q)) {
    const e = facts.extras;
    return {
      answer: `${facts.battingTeam} have received ${e.total} extras in the current innings: ${e.wide} wide, ${e.noball} no-ball, ${e.bye} bye, and ${e.legbye} leg-bye.`,
      grounded: true,
      refused: false,
      source: 'deterministic-facts',
      factsUsed: [`extras: ${JSON.stringify(e)}`],
      matchSeq: scorecard.lastSeq,
    };
  }

  if (/\b(target|need|require|rrr|required\s*rate|chase|chasing)\b/.test(q)) {
    if (facts.target === null) {
      return {
        answer: `We are still in innings 1 (${facts.battingTeam} ${facts.score} in ${facts.overs} overs, CRR ${facts.runRate}). No chase target is set yet.`,
        grounded: true,
        refused: false,
        source: 'deterministic-facts',
        factsUsed: [`score: ${facts.score}`, `overs: ${facts.overs}`, 'target: null'],
        matchSeq: scorecard.lastSeq,
      };
    }
    if (facts.result) {
      return {
        answer: `The chase is complete! Target was ${facts.target}. Result: ${facts.result}.`,
        grounded: true,
        refused: false,
        source: 'deterministic-facts',
        factsUsed: [`target: ${facts.target}`, `result: ${facts.result}`],
        matchSeq: scorecard.lastSeq,
      };
    }
    return {
      answer: `${facts.battingTeam} need ${facts.requiredRuns} runs from ${facts.ballsRemaining} balls to chase ${facts.target} (RRR: ${facts.requiredRunRate ?? 0}, CRR: ${facts.runRate}).`,
      grounded: true,
      refused: false,
      source: 'deterministic-facts',
      factsUsed: [`target: ${facts.target}`, `requiredRuns: ${facts.requiredRuns}`, `ballsRemaining: ${facts.ballsRemaining}`, `rrr: ${facts.requiredRunRate}`],
      matchSeq: scorecard.lastSeq,
    };
  }

  if (/\b(partnership|stand)\b/.test(q)) {
    return {
      answer: `The current partnership is ${facts.partnership.runs} runs off ${facts.partnership.balls} legal balls for ${facts.battingTeam}.`,
      grounded: true,
      refused: false,
      source: 'deterministic-facts',
      factsUsed: [`partnership: ${facts.partnership.runs}(${facts.partnership.balls})`],
      matchSeq: scorecard.lastSeq,
    };
  }

  if (/\b(highest\s*over|biggest\s*over|most\s*expensive\s*over|best\s*over)\b/.test(q)) {
    if (facts.overSummaries.length === 0) {
      return {
        answer: 'No over data has been recorded yet.',
        grounded: true,
        refused: false,
        source: 'deterministic-facts',
        factsUsed: ['overSummaries: []'],
        matchSeq: scorecard.lastSeq,
      };
    }
    const maxOver = [...facts.overSummaries].sort((a, b) => b.runs - a.runs)[0];
    return {
      answer: `The highest-scoring over so far is innings ${maxOver.innings}, over ${maxOver.over} with ${maxOver.runs} runs (${maxOver.wickets} wicket${maxOver.wickets === 1 ? '' : 's'}).`,
      grounded: true,
      refused: false,
      source: 'deterministic-facts',
      factsUsed: [`highestOver: I${maxOver.innings} O${maxOver.over} = ${maxOver.runs}`],
      matchSeq: scorecard.lastSeq,
    };
  }

  if (/\b(last\s*ball|latest\s*ball|previous\s*ball|what\s+just\s+happened)\b/.test(q)) {
    if (!facts.lastBall) {
      return {
        answer: 'No deliveries have been bowled yet in this match cycle.',
        grounded: true,
        refused: false,
        source: 'deterministic-facts',
        factsUsed: ['lastBall: null'],
        matchSeq: scorecard.lastSeq,
      };
    }
    const b = facts.lastBall;
    return {
      answer: `Last ball (${b.overLabel}): ${b.commentary || `${b.bowler} to ${b.striker}, ${b.totalRuns} run(s)${b.isWicket ? ' — WICKET' : ''}.`}`,
      grounded: true,
      refused: false,
      source: 'deterministic-facts',
      factsUsed: [`lastBall: ${b.overLabel} ${b.bowler}->${b.striker}`],
      matchSeq: scorecard.lastSeq,
    };
  }

  if (/\b(score|run\s*rate|crr|status|who\s+is\s+winning|who\s+won|result|overs)\b/.test(q)) {
    if (facts.result) {
      return {
        answer: `Match result: ${facts.result}. ${facts.innings1Summary?.team} posted ${facts.innings1Summary?.runs}/${facts.innings1Summary?.wickets} (${facts.innings1Summary?.overs}), and ${facts.innings2Summary?.team} finished on ${facts.innings2Summary?.runs}/${facts.innings2Summary?.wickets} (${facts.innings2Summary?.overs}).`,
        grounded: true,
        refused: false,
        source: 'deterministic-facts',
        factsUsed: [`result: ${facts.result}`],
        matchSeq: scorecard.lastSeq,
      };
    }
    const chaseNote = facts.target !== null
      ? ` Chasing ${facts.target}, they need ${facts.requiredRuns} off ${facts.ballsRemaining} balls (RRR ${facts.requiredRunRate ?? 0}).`
      : '';
    return {
      answer: `${facts.battingTeam} are ${facts.score} in ${facts.overs} overs (run rate ${facts.runRate}) in innings ${facts.currentInnings}.${chaseNote}`,
      grounded: true,
      refused: false,
      source: 'deterministic-facts',
      factsUsed: [`score: ${facts.score}`, `overs: ${facts.overs}`, `crr: ${facts.runRate}`],
      matchSeq: scorecard.lastSeq,
    };
  }

  if (/\b(fall\s+of\s+wicket|fow|wickets\s+fell|who\s+got\s+out|dismiss)\b/.test(q)) {
    if (facts.fallOfWickets.length === 0) {
      return {
        answer: 'No wickets have fallen yet in this match cycle.',
        grounded: true,
        refused: false,
        source: 'deterministic-facts',
        factsUsed: ['fallOfWickets: []'],
        matchSeq: scorecard.lastSeq,
      };
    }
    const latest = facts.fallOfWickets.slice(-4).map((f) => `${f.batter} (${f.runs}/${f.wicketNumber} at ${f.overs}, ${f.dismissalText})`).join('; ');
    return {
      answer: `Total wickets fallen: ${facts.fallOfWickets.length}. Latest: ${latest}.`,
      grounded: true,
      refused: false,
      source: 'deterministic-facts',
      factsUsed: [`fallOfWicketsCount: ${facts.fallOfWickets.length}`],
      matchSeq: scorecard.lastSeq,
    };
  }

  // Specific player stats lookup
  if (matchedBatter || matchedBowler) {
    const parts: string[] = [];
    const factsUsed: string[] = [];
    if (matchedBatter) {
      parts.push(
        `${matchedBatter.name} (${matchedBatter.team}) batting: ${matchedBatter.runs} runs off ${matchedBatter.balls} balls (${matchedBatter.fours}x4, ${matchedBatter.sixes}x6, SR ${matchedBatter.strikeRate}, ${matchedBatter.status}).`,
      );
      factsUsed.push(`batter: ${matchedBatter.name} ${matchedBatter.runs}(${matchedBatter.balls})`);
    }
    if (matchedBowler) {
      parts.push(
        `${matchedBowler.name} (${matchedBowler.team}) bowling: ${matchedBowler.wickets}/${matchedBowler.runs} in ${matchedBowler.overs} overs (econ ${matchedBowler.economy}).`,
      );
      factsUsed.push(`bowler: ${matchedBowler.name} ${matchedBowler.wickets}/${matchedBowler.runs}`);
    }
    return {
      answer: parts.join(' '),
      grounded: true,
      refused: false,
      source: 'deterministic-facts',
      factsUsed,
      matchSeq: scorecard.lastSeq,
    };
  }

  if (/\b(summary|recap|highlight|how\s+is\s+the\s+match|overview)\b/.test(q)) {
    const top = facts.topScorers[0];
    const bw = facts.topBowlers[0];
    const pieces = [`${facts.title}: ${facts.battingTeam} are ${facts.score} (${facts.overs} ov, CRR ${facts.runRate}) in innings ${facts.currentInnings}.`];
    if (top) pieces.push(`Top scorer: ${top.name} with ${top.runs} (${top.balls}b).`);
    if (bw) pieces.push(`Leading bowler: ${bw.name} with ${bw.wickets}/${bw.runs} (${bw.overs} ov).`);
    if (facts.target !== null && !facts.result) pieces.push(`Target ${facts.target}: need ${facts.requiredRuns} off ${facts.ballsRemaining} balls.`);
    if (facts.result) pieces.push(`Result: ${facts.result}.`);
    return {
      answer: pieces.join(' '),
      grounded: true,
      refused: false,
      source: 'deterministic-facts',
      factsUsed: ['summary', `score: ${facts.score}`],
      matchSeq: scorecard.lastSeq,
    };
  }

  return null;
}

export async function askMatch(
  question: string,
  scorecard: MatchScorecard,
  cycleBalls: BallRecord[],
): Promise<AskResponse> {
  const cleanQuestion = question.trim();
  const facts = buildMatchFacts(scorecard, cycleBalls);

  // Guard 1: Refuse clearly out-of-scope / non-stored questions immediately
  for (const pattern of OUT_OF_SCOPE_PATTERNS) {
    if (pattern.test(cleanQuestion)) {
      return {
        answer: "I can only answer questions from this match's stored ball-by-ball data. I don't have information on weather, salaries, career history, ball speed, umpires, or future predictions.",
        grounded: true,
        refused: true,
        source: 'refusal-guard',
        factsUsed: [],
        matchSeq: scorecard.lastSeq,
      };
    }
  }

  // Guard 2: Exact deterministic stat resolver (zero chance of hallucinated numbers)
  const exact = deterministicAnswer(cleanQuestion, facts, scorecard);
  if (exact) {
    return exact;
  }

  // Guard 3: If an LLM is configured, pass ONLY MatchFacts JSON and verify every number in output
  const llm = getActiveLlm();
  if (llm) {
    try {
      const answer = await llm.generate(
        'You are Krikbuzz Match AI. Answer the user question using ONLY the JSON match facts provided. NEVER invent, estimate, or recall any number, player, or event not explicitly in the JSON. If the JSON does not contain the answer, politely refuse and state that the stored match data does not include that detail. Keep answers under 3 sentences.',
        `Match Facts JSON:\n${JSON.stringify(facts)}\n\nQuestion: ${cleanQuestion}`,
        180,
      );
      const trimmed = answer.trim();
      const refused = /don't have|do not have|not included|not available|cannot answer|can't answer|no data/i.test(trimmed);
      if (trimmed && verifyNumbersInFacts(trimmed, facts)) {
        return {
          answer: trimmed,
          grounded: true,
          refused,
          source: 'llm',
          factsUsed: [`matchSeq:${scorecard.lastSeq}`, `balls:${facts.totalBallsRecorded}`],
          matchSeq: scorecard.lastSeq,
        };
      }
      // Number verifier caught an ungrounded figure! Refuse safely instead of hallucinating.
      return {
        answer: "I couldn't verify a grounded answer from the stored match data for that question. Try asking about the current score, top scorer, best bowler, extras, sixes, target, or last ball.",
        grounded: true,
        refused: true,
        source: 'refusal-guard',
        factsUsed: [],
        matchSeq: scorecard.lastSeq,
      };
    } catch {
      // fall through to safe refusal
    }
  }

  return {
    answer: `I don't have enough stored match data to answer "${cleanQuestion}". Try asking: "Who is the top scorer?", "Who has the most wickets?", "What is the current score and run rate?", "How many extras?", "Who hit the most sixes?", or "What happened on the last ball?"`,
    grounded: true,
    refused: true,
    source: 'refusal-guard',
    factsUsed: [],
    matchSeq: scorecard.lastSeq,
  };
}

// =============================================================================
// 5. G2 AI Innings Summary (3 Grounded Highlights)
// =============================================================================

export async function generateInningsSummary(
  scorecard: MatchScorecard,
  inningsNum: 1 | 2,
): Promise<InningsSummary> {
  const inn = inningsNum === 1 ? scorecard.innings1 : scorecard.innings2!;
  const batters = [...inn.battingCard].sort((a, b) => b.runs - a.runs || a.balls - b.balls);
  const bowlers = [...inn.bowlingCard].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);
  const bigOver = [...inn.overTotals].sort((a, b) => b.runs - a.runs)[0];

  const topBatter = batters[0];
  const topBowler = bowlers[0];

  const fallbackHighlights: string[] = [
    topBatter
      ? `${topBatter.name} anchored the innings with ${topBatter.runs} off ${topBatter.balls} balls (${topBatter.fours}x4, ${topBatter.sixes}x6, SR ${topBatter.strikeRate}).`
      : `${inn.battingTeam.name} posted ${inn.runs}/${inn.wickets} in ${inn.overs} overs.`,
    topBowler
      ? `${topBowler.name} led the ${inn.bowlingTeam.name} attack with figures of ${topBowler.wickets}/${topBowler.runs} in ${topBowler.overs} overs (econ ${topBowler.economy}).`
      : `${inn.bowlingTeam.name} conceded ${inn.extras.total} extras in the innings.`,
    bigOver
      ? `Over ${bigOver.over} was the pivotal momentum swing, yielding ${bigOver.runs} runs${bigOver.wickets > 0 ? ` and ${bigOver.wickets} wicket(s)` : ''}.`
      : `Scoring rate finished at ${inn.runRate} runs per over with ${inn.extras.total} extras.`,
  ];

  const fallbackSummary = inningsNum === 1
    ? `${inn.battingTeam.name} finished innings 1 at ${inn.runs}/${inn.wickets} in ${inn.overs} overs (RR ${inn.runRate}), setting ${inn.bowlingTeam.name} a target of ${inn.runs + 1}.`
    : `${inn.battingTeam.name} ended innings 2 on ${inn.runs}/${inn.wickets} (${inn.overs} overs, RR ${inn.runRate}). ${scorecard.result ?? ''}`.trim();

  const llm = getActiveLlm();
  if (llm) {
    const factPayload = {
      innings: inningsNum,
      battingTeam: inn.battingTeam.name,
      bowlingTeam: inn.bowlingTeam.name,
      runs: inn.runs,
      wickets: inn.wickets,
      overs: inn.overs,
      runRate: inn.runRate,
      targetSet: inningsNum === 1 ? inn.runs + 1 : null,
      result: scorecard.result,
      topBatter,
      topBowler,
      biggestOver: bigOver,
      extras: inn.extras.total,
    };

    try {
      const raw = await llm.generate(
        'Write a crisp innings summary and EXACTLY 3 bullet highlights using ONLY the JSON facts. Return valid JSON: {"summary": "...", "highlights": ["...", "...", "..."]}. Never invent any number or player.',
        JSON.stringify(factPayload),
        220,
      );
      const match = raw.match(/\{[\s\S]*\}/);
      if (match) {
        const parsed = JSON.parse(match[0]) as { summary?: string; highlights?: string[] };
        if (
          parsed.summary &&
          Array.isArray(parsed.highlights) &&
          parsed.highlights.length === 3 &&
          verifyNumbersInFacts(parsed.summary + ' ' + parsed.highlights.join(' '), factPayload)
        ) {
          return {
            innings: inningsNum,
            cycle: scorecard.cycle,
            battingTeam: inn.battingTeam.name,
            runs: inn.runs,
            wickets: inn.wickets,
            overs: inn.overs,
            summary: parsed.summary.trim(),
            highlights: parsed.highlights.map((h) => h.trim()),
            source: 'llm',
            createdAt: new Date().toISOString(),
          };
        }
      }
    } catch {
      // use grounded fallback
    }
  }

  return {
    innings: inningsNum,
    cycle: scorecard.cycle,
    battingTeam: inn.battingTeam.name,
    runs: inn.runs,
    wickets: inn.wickets,
    overs: inn.overs,
    summary: fallbackSummary,
    highlights: fallbackHighlights,
    source: 'grounded-fallback',
    createdAt: new Date().toISOString(),
  };
}
