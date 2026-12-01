export const avatars = [
  ["teniska", "Rýchla teniska"],
  ["kometa", "Šprintujúca kométa"],
  ["zaba", "Skákajúca žaba"],
  ["robot", "Robot na intervaloch"],
  ["hrib", "Hríb na traili"],
  ["macka", "Mačka na rozkluse"],
  ["duch", "Duch nočného behu"],
  ["chobotnica", "Chobotnica na štafete"],
  ["astronaut", "Lunárny bežec"],
  ["kaktus", "Kaktus na púštnom behu"],
  ["netopier", "Netopier na nočnom behu"]
];

export function memberPhoto(member) {
  const id = member?.avatarId;
  return avatars.some(([avatarId]) => avatarId === id) ? `./assets/members/${id}.svg` : "";
}
