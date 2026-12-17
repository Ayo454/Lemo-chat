function makeDemoPortrait(background, skin, hair, shirt) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" fill="${background}"/><path d="M17 128c4-26 20-39 47-39s43 13 47 39" fill="${shirt}"/><path d="M47 85V69h34v16c-4 9-30 9-34 0" fill="${skin}"/><ellipse cx="64" cy="51" rx="28" ry="34" fill="${skin}"/><path d="M35 52c-4-29 10-43 30-43 23 0 34 17 28 44-5-7-8-16-9-24-11 11-27 16-47 15-1 4-1 6-2 8" fill="${hair}"/><ellipse cx="54" cy="53" rx="2.4" ry="3" fill="#292322"/><ellipse cx="75" cy="53" rx="2.4" ry="3" fill="#292322"/><path d="M57 68c5 4 10 4 15 0" fill="none" stroke="#743e3b" stroke-linecap="round" stroke-width="2.5"/><path d="M42 46c4-3 9-4 14-2m15 0c5-2 10-1 14 2" fill="none" stroke="${hair}" stroke-linecap="round" stroke-width="3"/></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

window.LumaDemoAvatars = {
  maya: makeDemoPortrait("#d7a8a2", "#a96550", "#30242b", "#527d73"),
  jordan: makeDemoPortrait("#86b9b3", "#d79a72", "#352a25", "#52678c"),
  amara: makeDemoPortrait("#d7bc91", "#89513d", "#211c22", "#b26f58"),
  friends: makeDemoPortrait("#a7bc8c", "#c48a65", "#46352a", "#60794b"),
  noah: makeDemoPortrait("#91a3c6", "#d6a17f", "#49372e", "#536e8a")
};
