import type { NormalizedExercise } from '@/types/exercise';

export const exerciseFacilityLabels = {
  bench: '训练凳',
  'preacher-bench': '牧师凳',
  'hyperextension-bench': '背伸训练凳',
  rack: '杠铃架',
  'stable-support': '稳固支撑面',
  wall: '可支撑身体的墙面',
  'step-platform': '稳固踏台',
  'stability-ball': '健身球',
  'bosu-ball': '半圆平衡球',
  'balance-board': '平衡板',
  'captains-chair': '悬垂举腿架',
  'vertical-pole': '固定竖杆',
  box: '跳箱或稳固高台',
  'pull-up-bar': '引体杆',
  'neutral-grip-handles': '可对握的高位把手',
  'parallel-bars': '双杠',
  'suspension-trainer': '吊带与牢固锚点',
  'low-bar': '稳固的低横杆',
  'row-support': '稳固的低横杆或有牢固锚点的吊带',
  'row-grip': '划船用横杆或把手',
  'horizontal-support': '胸高横杆或稳固横向支撑',
  'leg-curl-machine': '腿弯举器械',
  towel: '毛巾',
  rings: '吊环与牢固锚点',
} as const;

export type ExerciseFacility = keyof typeof exerciseFacilityLabels;

export interface ExerciseFacilityAvailability {
  readonly available?: readonly ExerciseFacility[];
  readonly unavailable?: readonly ExerciseFacility[];
}

export function isExerciseFacilityAvailability(value: unknown): value is ExerciseFacilityAvailability {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const seen = new Set<string>();
  for (const [key, items] of Object.entries(value)) {
    if ((key !== 'available' && key !== 'unavailable') || !Array.isArray(items)) return false;
    for (const item of items) {
      if (typeof item !== 'string' || !Object.hasOwn(exerciseFacilityLabels, item) || seen.has(item)) return false;
      seen.add(item);
    }
  }
  return true;
}

/** 附属设施取动作名称的明确变式和原文开头的必要设置，选用说明不计入。 */
export function requiredExerciseFacilities(exercise: NormalizedExercise): ExerciseFacility[] {
  const { equipment, name, instructionSteps } = exercise;
  const setup = instructionSteps.en.slice(0, 4)
    .filter((step) => !/\b(?:optional(?:ly)?|if (?:needed|desired|available|you (?:want|prefer))|alternatively|you (?:can|may))\b/i.test(step))
    .join(' ');
  const evidence = `${name} ${setup}`;
  const facilities: ExerciseFacility[] = [];

  const usesStep = /\bstep[- ]up\b/i.test(name)
    || /\b(?:toes on an elevated surface|stand on a raised platform|bench or (?:a )?step|edge of a step or (?:a sturdy )?platform)\b/i.test(setup);
  if (usesStep) facilities.push('step-platform');
  const raisedSupport = /\braised surface, such as a bench or parallel bars\b/i.test(setup);
  const footSupport = /\bfeet (?:elevated on a stable surface|against a wall or other stable surface)\b/i.test(setup);
  if (/\bpreacher (?:curl )?bench\b/i.test(setup)) {
    facilities.push('preacher-bench');
  } else if (/\bhyperextension bench\b/i.test(setup)) {
    facilities.push('hyperextension-bench');
  } else if (raisedSupport || footSupport
    || /\b(?:bench or (?:a )?(?:chair|sturdy surface|pad)|chair or (?:a )?bench|hands? on a (?:stable (?:support|surface)|wall or (?:stable surface|sturdy object|railing))|hold onto a stable (?:object|support)|grab onto something stable)\b/i.test(setup)) {
    facilities.push('stable-support');
  } else if (!/\bbench or (?:a )?(?:step|mat)\b/i.test(setup) && /\b(?:(?:on|across|against|onto|over|edge of|in front of|facing away from) (?:an? |the )?|(?:adjust|set(?: up)?) (?:an? |the )?)(?:(?:flat|incline|inclined|decline|declined|adjustable|exercise|weight) )*bench\b/i.test(setup)) {
    facilities.push('bench');
  }
  if (equipment !== 'smith machine' && /\b(?:(?:off|set up a barbell on) (?:a |the )?(?:barbell |bench |squat |power )?rack|unrack (?:the |a )?barbell)\b/i.test(setup)) facilities.push('rack');

  if (equipment !== 'stability ball' && /\b(?:stability|exercise|swiss) ball\b/i.test(evidence)) facilities.push('stability-ball');
  if (equipment !== 'bosu ball' && /\bbosu(?: ball)?\b/i.test(evidence)) facilities.push('bosu-ball');
  if (equipment === 'body weight') {
    if (/\bbalance board\b/i.test(evidence)) facilities.push('balance-board');
    if (/\bcaptain's chair\b/i.test(setup)) facilities.push('captains-chair');
    if (/\bvertical (?:pole|bar)\b/i.test(setup)) facilities.push('vertical-pole');
  }
  if (/\b(?:box jump|on (?:a |the )?box|box or (?:a |an )?(?:platform|elevated surface))\b/i.test(evidence)) facilities.push('box');
  if (/\b(?:back against (?:a |the )?wall|stand facing a wall|find a wall|kick your legs up towards the wall)\b/i.test(setup)) facilities.push('wall');

  const usesSeparateBars = !['leverage machine', 'assisted', 'smith machine', 'sled machine', 'cable'].includes(equipment);
  if (usesSeparateBars && /\b(?:(?:pull[- ]up|overhead|high) bar|hanging from a bar)\b/i.test(setup)) {
    facilities.push(/\b(?:neutral|parallel) grip\b/i.test(evidence) ? 'neutral-grip-handles' : 'pull-up-bar');
  } else if (usesSeparateBars && !raisedSupport && /\b(?:parallel|dip) bars\b/i.test(evidence)) {
    facilities.push('parallel-bars');
  }
  if (/\bbar at waist height\b/i.test(setup)) {
    facilities.push(/\bor use a suspension trainer\b/i.test(setup) ? 'row-support' : 'low-bar');
  } else if (/\b(?:set up|attach|find) a suspension trainer\b/i.test(setup)) {
    facilities.push('suspension-trainer');
  } else if (/\bsturdy object or suspension trainer\b/i.test(setup)) {
    facilities.push('row-support');
  }
  if (usesSeparateBars && /\bbar or handles\b/i.test(setup)) facilities.push('row-grip');
  if (/\b(?:hang|hanging) from (?:the |gymnastic |a pair of )?rings\b/i.test(setup)) facilities.push('rings');
  if (/\bbar or a sturdy horizontal surface\b/i.test(setup)) facilities.push('horizontal-support');
  if (equipment === 'body weight' && /\bon (?:a |the )?leg curl machine\b/i.test(setup)) facilities.push('leg-curl-machine');
  if (/\b(?:hold|holding) a towel\b/i.test(setup)) facilities.push('towel');
  return facilities;
}

export function checkExerciseFacilities(exercise: NormalizedExercise, availability?: ExerciseFacilityAvailability) {
  const required = requiredExerciseFacilities(exercise);
  const missing: ExerciseFacility[] = [];
  const unknown: ExerciseFacility[] = [];
  for (const facility of required) {
    if (availability?.unavailable?.includes(facility)) missing.push(facility);
    else if (!availability?.available?.includes(facility)
      && !(facility === 'stable-support' && availability?.available?.includes('bench'))
      && !(facility === 'row-support' && availability?.available?.some((item) => item === 'low-bar' || item === 'suspension-trainer'))) unknown.push(facility);
  }
  return { required, missing, unknown };
}
