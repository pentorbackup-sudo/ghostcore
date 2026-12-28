// Shared by the chat picker and the desktop reaction validation.
(function (root) {
  const groups = [
    { name: "Gesichter", items: [
      ["😀","Grinsen froh"],["😃","Freude"],["😄","Lachen glücklich"],["😁","Grinsen"],
      ["😂","Lachen Tränen lustig"],["🤣","Totlachen"],["🙂","Lächeln"],["😉","Zwinkern"],
      ["😊","Lächeln freundlich"],["😍","Herz Augen verliebt"],["🥰","Liebe Herzen"],["😘","Kuss"],
      ["😎","Cool Sonnenbrille"],["🤔","Denken Frage"],["😮","Überrascht wow"],["😅","Schwitzen lachen"],
      ["😢","Traurig weinen"],["😭","Weinen laut"],["😴","Müde schlafen"],["😡","Wütend"],
      ["🥺","Bitte traurig"],["🤩","Sterne begeistert"],["😜","Frech Zunge"],["🙃","Umgedreht"]
    ]},
    { name: "Gesten", items: [
      ["👍","Daumen hoch gut"],["👎","Daumen runter"],["👏","Applaus klatschen"],["🙌","Jubel"],
      ["👋","Hallo winken"],["👌","Okay perfekt"],["✌️","Peace Sieg"],["🤝","Handshake zusammen"],
      ["🙏","Danke bitte"],["💪","Stark Muskeln"],["🫡","Salut"],["🤞","Glück"]
    ]},
    { name: "Herzen", items: [
      ["❤️","Herz rot Liebe"],["💜","Herz lila"],["💙","Herz blau"],["💚","Herz grün"],
      ["🧡","Herz orange"],["🩷","Herz rosa"],["🤍","Herz weiß"],["🖤","Herz schwarz"],
      ["💔","Herz gebrochen"],["💕","Zwei Herzen"],["💖","Herz glitzernd"],["💯","Hundert perfekt"]
    ]},
    { name: "Gaming", items: [
      ["🔥","Feuer hot"],["🎮","Game Controller spielen"],["🏆","Pokal gewinnen"],["🎯","Ziel Treffer"],
      ["⚡","Blitz schnell"],["🚀","Rakete starten"],["✨","Funkeln Sterne"],["⭐","Stern"],
      ["💀","Tot skull"],["🎉","Party feiern"],["🥳","Feiern Party"],["🎧","Kopfhörer Musik"]
    ]}
  ];
  const reactions = ["❤️","😂","🔥","👍","😮","😢","🎮","😀","🤣","😍","🥰","😎","🤔","😭","🥺","🤩","👏","🙌","👋","👌","🙏","💪","💜","💯","🏆","🎯","⚡","🚀","✨","💀","🎉","🥳"];
  const api = { groups, reactions };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.GhostSocialEmojis = api;
})(globalThis);
