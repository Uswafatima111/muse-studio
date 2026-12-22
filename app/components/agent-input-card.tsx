"use client";

import type { AgentAnswer, AgentInputRequest } from "@fal-ai/client";
import type { InputCardCallbacks } from "../agent-utils";

type Props = InputCardCallbacks & { input: AgentInputRequest };

export function AgentInputCard({ input, selections, textAnswers, onSelect, onText, onAnswer }: Props) {
  return <div className="agent-input-card">
    <strong>{input.kind === "approval" ? "Approval needed" : "A quick question"}</strong>
    <p>{input.prompt}</p>
    {input.kind === "approval" ? <div className="input-actions">{input.accepted_answers.map(decision => <button key={decision} onClick={() => onAnswer(input, { kind: "approval", decision })}>{decision === "approve" ? "Approve" : "Decline"}</button>)}</div> : <>
      {input.questions.map(question => <div className="agent-question" key={question.id}>
        <label>{question.text}</label>
        {question.options.map(option => <button className={selections[question.id]?.includes(option.id) ? "chosen" : ""} key={option.id} onClick={() => onSelect(question.id, option.id, question.multiple)}>{option.label}{option.description ? <small>{option.description}</small> : null}</button>)}
        {question.allow_text && <input value={textAnswers[question.id] ?? ""} onChange={event => onText(question.id, event.target.value)} placeholder="Or write your own answer"/>}
      </div>)}
      <button className="answer-submit" onClick={() => {
        const answer: AgentAnswer = { kind: "answers", answers: input.questions.map(question => ({ question_id: question.id, selected_option_ids: selections[question.id] ?? [], ...(textAnswers[question.id]?.trim() ? { text: textAnswers[question.id].trim() } : {}) })) };
        onAnswer(input, answer);
      }}>Continue</button>
    </>}
  </div>;
}
