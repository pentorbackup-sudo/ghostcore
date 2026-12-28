const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path");
const {bundledGameArtwork}=require("./game-library");
test("ordnet Roblox und ROB RUN getrennte Breitbilder zu",()=>{
  assert.equal(bundledGameArtwork({name:"Roblox Player"}),"roblox-wide.jpg");
  assert.equal(bundledGameArtwork({name:"ROB RUN"}),"rob-run-wide.jpg");
  assert.equal(bundledGameArtwork({name:"Andere Bezeichnung",launch:{type:"steam",appId:"4262460"}}),"rob-run-wide.jpg");
  assert.equal(bundledGameArtwork({name:"Anderes Spiel"}),null);
  for(const name of ["roblox-wide.jpg","rob-run-wide.jpg"])
    assert.ok(fs.statSync(path.join(__dirname,"app","assets","game-art",name)).size>10000);
});
