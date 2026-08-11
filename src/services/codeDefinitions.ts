/**
 * Hand-curated code definitions — CURRENTLY NOT USED.
 *
 * The prompts are generated from Codebook.xlsx (see buildCodeBlock in
 * llmService.ts). This snapshot of the researcher's edited wording is kept in
 * case that decision is reversed; nothing imports it today.
 */
export const CURATED_CODE_TEXT = `### 1.1.1 Individual Agent
Dimension: 1. Focus of Observation
Category: 1.1 Agents
Description: 색/위치로 식별 가능한 단일 에이전트의 행동·상태·역할·성과에 초점. 신호: 단수 주체("the grey robot", "green", "the weaker one"). 포함: 한 에이전트만 평가하면 팀 맥락에서 언급돼도 Individual 단독. 제외: 두 개체를 비교/상호작용 → 1.1.2, 집단 전체 성과만 → 1.1.3.
Example: The yellow robot is very inefficient with its movement

### 1.1.2 Multiple Agents
Dimension: 1. Focus of Observation
Category: 1.1 Agents
Description: 둘 이상을 여전히 구분 가능한 개별 개체로 두고 그들 간 상호작용/비교/역할분담을 관찰. 판정 기준: 개별 에이전트의 기여를 분리해 말할 수 있으면 Multiple. 신호: 복수의 특정 에이전트 개체 + 관계 서술어("red and yellow worked together", "got in each other's way", "one loads while the other waits", traffic jam). 제외: 개별 에이전트로 분해하지 않고 집단 전체 성과로만 말하면 → 1.1.3.
Example: The red robot and the yellow robot worked well together in this segment.

### 1.1.3 Team as a Whole
Dimension: 1. Focus of Observation
Category: 1.1 Agents
Description: 개별로 분해하지 않고 전체 팀을 하나의 단위로 보아 협업/조율/집단 수행에 초점. 신호: 집단/집합 관련 서술어("teamwork", "collaboration", "everyone on the same page", "working together"). Tiebreaker("the robots/they"): 서술어가 집단 속성이면 Team, 에이전트 사이 병렬적인 행동 및 상호작용이면 Multiple. 제외: 특정 에이전트 지목 → 1.1.1.
Example: Some great teamwork here. Everyone on the same page.

### 1.2.1 Task Resources/ Environment
Dimension: 1. Focus of Observation
Category: 1.2 Environment
Description: 관찰/평가 대상이 자원, 기계, 작업공간, 환경 상태 그 자체일 때. 포함: "the left machine isn't being used", "a box the robots can't reach". 제외: 기계가 에이전트 행동의 대상·목적지일 뿐이면 초점은 행동 → 1.1.x. "loading the machine"의 초점은 행동이지 기계가 아님.
Example: The machine to the left isn't being used; would save time to use it.

### 1.4 Other
Dimension: 1. Focus of Observation
Description: 관찰 대상을 알 수 없을 때만. 포함: 대상 없는 평가어("Negative", "Inefficiency", "A little more waiting"). 제외: 집단/팀 해석이 가능하면 → 1.1.3.

### 2.1 Agent Movement and Navigation
Dimension: 2. Observed Behavior
Description: 물체와 무관한 에이전트의 이동 경로·방향 전환·위치 선정·공간 탐색. 신호: moving around, wandering, lost, path, route, 방향 전환, 서성임. 제외: 물체를 들고 이동해도 초점이 전달/적재면 → 2.2.1.
Example: Yellow robot is wandering aimlessly.

### 2.2.1 Physical Coordination
Dimension: 2. Observed Behavior
Category: 2.2 Agent Coordination
Description: 에이전트 간 물리적 상호작용 (접근·반응·충돌·막힘·지원·양보) 신호: bumping, getting in each other's way, blocked, jammed, 충돌, 지원. 제외: 협업 성과 평가는 여기 아님 → 2.3.2 / 2.2.2.
Example: The AI seem to be bumping into each other.

### 2.2.2 Role and Work Distribution
Dimension: 2. Observed Behavior
Category: 2.2 Agent Coordination
Description: 에이전트 간 분업 구조 자체 (역할 분담·작업 배분·구역 배정·기여도 차이 명시될때만) 트리거: assigned a section, doing separate things, same task 중복, "not doing anything"(팀 내 제 몫 안 함), 기여도 차이. 제외: 물체 취급 오류 → 2.2.1 · 단순히 느림/비효율 → 2.3.2 · 특정 기계 미사용 → 2.3.1.

### 2.3.1 Object handling
Dimension: 2. Observed Behavior
Category: 2.3 Agent Interaction w/ environment
Description: 특정 물체(box/part)를 집기·운반·배치·전달·적재하는 행동. 물체가 초점. 신호: pick up, drop, place, load, hand off, 파트/박스 취급. 제외: 물체 언급 없이 이동만 → 2.1.1.
Example: The red robot repeatedly tries to place parts into the same location.

### 2.3.2 Resource and Environment Use
Dimension: 2. Observed Behavior
Category: 2.3 Agent Interaction w/ environment
Description: 특정 작업 자원·기계·공간을 활용·관리·선택하는 방식(사용/미사용). 신호: machine ignored, use the second/next machine, 미활용, 특정 기계에만 적재.
Example: The robots were completing the same task rather than doing separate things to help each other.

### 2.4 Task progress and performance
Dimension: 2. Observed Behavior
Description: 과업의 진행·완료·효율성·전체 수행 결과에 대한 평가어가 명시될 때만. 트리거: efficient/inefficient, productive, fast/slow, waste time, completed/behind, weakest link, doing a good job. 제외: 구체적인 행동에 긍정/부정 뉘앙스만 붙은 것 ≠ Progress. 충돌·유휴 자체(→ 2.1.2 / 2.2.2)는 성과 트리거가 함께 있을 때만 병기.
Example: The robots don't make use of the eastern most machine.

### 2.5 Other
Dimension: 2. Observed Behavior
Description: (no description given — apply the code only if the code name plainly fits and no other code in this dimension does.)

### 3.1 Fixed-Agent Tracking
Dimension: 3 Monitoring Strategy
Description: 색·이름으로 특정된 단일 에이전트 한 명을 지속적으로 좇으며 그 행동을 관찰.
신호: 한 에이전트 중심 서술 — "the orange robot…", "Yellow…".
제외: 전체를 보며 한 명을 잠깐 언급 → 3.2 / 특정 사건이 계기 → 3.3.
Example: The orange robot seems to lack any type of direction.

### 3.2 Overall Process Monitoring
Dimension: 3 Monitoring Strategy
Description: 개별 에이전트나 단일 사건이 아니라 전체 작업 흐름·협업 과정, 또는 그 진행·패턴을 전반적으로 관찰.
포함:
현재 집단 상태 스냅샷 — "Strong coordination", "Good teamwork so far", "The robots were in each other's way"
시간에 걸친 진행·패턴 — "initially…then…", "They continue to delay time", "They soon got back to not being efficient"
주의: 이 코드를 기본값으로 쓰지 말 것. 3.1·3.3을 먼저 배제한 뒤에
Example: Good teamwork so far

### 3.3 Event-Triggered Monitoring
Dimension: 3 Monitoring Strategy
Description: 충돌·jam·특정 행동 같은 하나의 눈에 띄는 이산 사건이 주의를 촉발한 경우.
신호: 단일 사건 지목 — traffic jam, blocked, "ran into", here 그 순간.
제외: 지속적인 흐름 및 진행 관찰 → 3.2.
Example: Pink gray and blue robots... ran into a traffic jam with each other, leaving them all stuck.

### 3.4 Other
Dimension: 3 Monitoring Strategy
Description: 어떤 패턴도 읽히지 않을 만큼 짧거나 모호, 또는 기존 범주 밖.
신호: 대상·계기 없는 평가어 — "Negative", "Inefficiency".
제외: 애매하다고 3.2로 기본 처리 금지. 전략이 안 읽히면 3.2가 아니라 3.4.
Example: Everyone stopped? Maybe its just over.

### 4.1 Single Event / Momentary
Dimension: 4 Temporal Scope of Observation
Description: 한 시점의 단일·순간적 행동/짧은 사건. 신호: 특정 순간 행동 — handed, blocked, picked up, dropping off, "this moment". 제외: 지속·반복되면 → 4.2 · 전환이면 → 4.3.
Example: The yellow robot has blocked the red robot from bringing in a box

### 4.2 Sustained/ Repeated Behavior
Dimension: 4 Temporal Scope of Observation
Description: 시간에 걸쳐 지속되는 상태이거나 여러 차례 반복되는 행동. 포함: 지속적인 행동("wandering aimlessly", "Strong coordination")과 셀 수 있는 반복("placing boxes over and over", "each time", "constantly") 모두. 주의: 기본값 금지 — 4.3·4.1을 먼저 배제한 뒤.
Example: Gray robot on the left seems to be wasting most of its time placing boxes over and over.

### 4.4 Behavior Change
Dimension: 4 Temporal Scope of Observation
Description: 시간에 따라 행동·전략·수행 방식 변화. 트리거: "start out…but", "initially…then", "got back to", "much better now", "improve over time", "by the end", "smoother than before".
Example: The AIs seem to start out getting in each others' way, but this seem to improve over time.

### 4.5 Other
Dimension: 4 Temporal Scope of Observation
Description: 시간 범위가 안 읽히거나 기존 범주 밖. 제외: 애매하다고 4.2로 기본 처리 금지.

### 5.1 Evaluative Judgment
Dimension: 5 Interpreting Behavior
Description: 관찰된 행동/수행을 긍정·부정·효율·비효율로 판단.
트리거: good/bad, efficient/inefficient, well/poorly, great, weak/strong, "good job";
Example: The green robot is the weakest link on the team.

### 5.2 Underlying State Inference
Dimension: 5 Interpreting Behavior
Description: 행동을 근거로 에이전트의 의도·목표·이해도·내부 상태를 추론.
트리거: seems confused/lost/unsure, "trying to", "wants to", "doesn't know", "found its rhythm".
Example: there seems to be confusion about the next step

### 5.3 Causal Explanation
Dimension: 5 Interpreting Behavior
Description: 특정 행동·결과의 원인·이유·메커니즘(X→Y)을 설명.
트리거: because, causing, due to, leading to, "held up", "preventing", "making yellow travel".
경계: 원인 연결 없이 결과만 평가하면 → 5.1.
Example: Pink gray and blue robots all have material and have ran into a traffic jam with each other, leaving them all stuck.

### 5.6 Other
Dimension: 5 Interpreting Behavior
Description: 기존 범주에 포함되지 않는 다른 형태의 해석이 나타난 경우.

### 6.1 Descriptive
Dimension: 6 Feedback Type
Description: 관찰한 행동·사건·상황을 평가나 제안 없이 사실 그대로 전달한 피드백.
경계: 칭찬·비판·제안·반사실 중 하나라도 있으면 6.1 아님. 순수 기술일 때만.
Example: the blue AI seems to have finally discovered the extra machine

### 6.2 Praise
Dimension: 6 Feedback Type
Description: 에이전트나 팀의 행동·협업·수행을 긍정적으로 평가한 피드백.
트리거: good, great, well, strong, efficient, "good job".
Example: Strong coordination, Great start

### 6.3 Criticism
Dimension: 6 Feedback Type
Description: 에이전트나 팀의 행동·협업·수행의 문제점을 부정적으로 평가한 피드백.
트리거: inefficient, confused, wasting, poorly, "not working together".
Example: A lot of confusion here, very inefficient

### 6.4 Counterfactual
Dimension: 6 Feedback Type
Description: 실제로 일어나지 않은 과거의 대안적 상황을 상정하여, 에이전트가 무엇을 할 수 있었는지 / 했더라면 어땠을지를 서술한 피드백.
트리거: "could have", "would have", "should have (과거)", "if they had", "instead of X (they could Y)".
경계: 미래 지향 권고 → 6.5 Suggestion · 단순 부정 평가 → 6.3 Criticism
Example: ...if one of the robots were to utilize the far-right machine, they could have gotten done quicker.

### 6.5 Suggestion
Dimension: 6 Feedback Type
Description: 앞으로의 행동이나 시스템에 대한 개선책·대안을 제시한(미래 지향) 피드백.
트리거: should, could, need to, "would be better to", 개선 명령형.
Example: Yellow should either team with red and split the tasks, or otherwise do as red and grab the parts and boxes and work on their own.

### 6.10 Other
Dimension: 6 Feedback Type
Description: 기존 범주에 포함되지 않는 다른 형태의 피드백이 나타난 경우.

### 7.1 Attention Allocation
Dimension: 7 Monitoring Difficulties
Description: 여러 대상·구역·시점에 걸친 활동을 한 번에 다 볼 수 없어, 제한된 주의를 어디에·언제 나눌지 선택·전환해야 하는 데서 오는 어려움
Example: The only challenges were watching the ones with 4 agents, because it was more difficult to track them all and get a sense of what they were supposed to be doing

### 7.2 Behavior and Intent Understanding
Dimension: 7 Monitoring Difficulties
Description: 에이전트가 무엇을 하려는지(목표)·왜 그렇게 하는지(의도)를 추론하거나 다음 행동을 예측하기 어려운 경우. 초점은 행동의 의미·의도·예측 가능성.
Example: I found it a bit challenging to monitor certain robots because their movement was more erratic and less predictable.

### 7.3 Evaluation without a Reference
Dimension: 7 Monitoring Difficulties
Description: 목표·정답·비교 기준(reference/baseline)이 주어지지 않아, 수행의 좋고 나쁨을 판단하기 어려운 경우. 관찰자가 '잘한다'의 기준을 스스로 세워야 하는 부담.
Example: Trying to pinpoint what was efficient and not efficient. If I felt the robot was losing/wasting time... I gave feedback on that specific segment

### 7.4 Visual Complexity
Dimension: 7 Monitoring Difficulties
Description: 화면의 시각적 신호 자체를 판독하기 어려운 경우 — 색·형태가 비슷하거나, 객체가 겹치거나(occlusion), 요소·움직임이 시각적으로 붐벼(clutter) 무엇이 무엇인지 지각적으로 구별하기 어려움. 병목은 렌더링/디스플레이에 있고, 색·확대·배치·그래픽을 바꾸면 완화된다.
Example: I zeroed in on the colors. Better visuals/graphics

### 7.5 Other
Dimension: 7 Monitoring Difficulties
Description: 기존 범주에 포함되지 않는 다른 모니터링 어려움이 나타난 경우.

### 8.1 Agent Information
Dimension: 8 Design Implications
Description: 에이전트의 속내 (상태·의도·역할·지금 하는 작업·왜 그렇게 하는지 ) 를 겉으로 드러내 달라는 요청.
포함: 의도/계획을 보여줘 · 각자의 역할 표시 · 지금 무엇을 하는 중인지 표시 · 사고 과정/추론 노출.
제외: 색·라벨·레이아웃 등 화면 표현 개선(→8.3) · 성능 현황 표시(→8.2).
Example: I guess trying to see whether or not they were just waiting for the other agents to get done before sending more material in. Though it seemed like some bots for awhile weren't doing anything at all.

### 8.2 Task Progress and Efficiency
Dimension: 8 Design Implications
Description: 지금 무엇이 얼마나 잘 되고 있는지 (진행 상황·결과·수행 현황) 를 관찰자가 쉽게 파악하도록 돕는 장치가 필요하다는 요청.
포함: 진행 상황/완료 여부 표시 · 성공·실패 결과 표시 · 어느 에이전트가 병목인지 · 얼마나 효율적인지 현황 표시.
제외: 좋고 나쁨을 판단할 기준·비교대상을 달라는 것(→8.4) · 내부 의도(→8.1) · 단순 성능 서술만 있고 지원 요청이 없으면 x
Example: Find ways to be more efficient, so you are not waiting on one another and make sure to be making best use of all your resources.
I was looking for th most efficient use of the space. A robot needed to take the least number of steps from one activity to the other.

### 8.3 Information Presentation
Dimension: 8 Design Implications
Description: 정보를 화면에 보여주는 방식 (색·대비·식별 라벨·구분 표식·레이아웃·시각적 혼잡 완화·재생속도) 을 개선해 달라는 요청.
포함: 색/대비 개선 · 로봇 구분용 라벨·마크 · 겹침·혼잡 줄이기 · 속도 조절 · 시각화 개선.
제외: 에이전트 내부 의도 노출(→8.1) · 성능 현황 정보(→8.2) · 판단 기준 제공(→8.4)
Example: Possibly more defined colors. Their colors were kind of dulled so telling them apart took effort.

### 8.4 Other
Dimension: 8 Design Implications
Description: 기존 범주에 포함되지 않는 다른 시스템 또는 인터페이스 개선 방향이 제시된 경우.`;

const blocks = new Map<string, string>();
for (const raw of CURATED_CODE_TEXT.split(/\n(?=### )/)) {
  const match = raw.match(/^### (\S+)/);
  if (match) blocks.set(match[1], raw.trim());
}

/** The curated block for a code, or undefined when the code isn't covered. */
export function curatedCodeBlock(code: string): string | undefined {
  return blocks.get(code);
}

export function curatedCodeCount(): number {
  return blocks.size;
}
