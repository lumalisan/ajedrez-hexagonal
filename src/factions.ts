import type { Participant, Player } from './types';
export const FACTIONS = {
  expansionist: { name: 'Expansionista', color: '#36b9ff' },
  conservationist: { name: 'Conservacionista', color: '#00A86B' },
} as const;
export function participantName(participant: Participant | undefined): string {
  return participant?.name.trim() || 'Invitado';
}

export function participantLabel(
  participant: Participant | undefined,
  fallback: string,
  translate: (value: string) => string = (value) => value,
): string {
  if (!participant) return fallback;
  const name = participant.name === 'Invitado' ? translate(participant.name) : participant.name;
  return participant.faction && participant.kind === 'human'
    ? name + ' · ' + translate(FACTIONS[participant.faction].name)
    : name;
}
export function participantColor(participant: Participant | undefined, player: Player): string {
  return participant?.faction
    ? FACTIONS[participant.faction].color
    : player === 0
      ? '#36b9ff'
      : '#ffb547';
}
