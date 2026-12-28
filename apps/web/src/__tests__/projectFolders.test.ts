import { it } from "node:test";
import assert from "node:assert/strict";
import { folderTrail, projectFolders } from "../components/projectFolders";

it("groups nested folders by immediate parent, including empty folders", () => {
  const { children, counts } = projectFolders(["A/10", "A/2", "B/2", "A/2"], [
    { folder: "A/2/Notes" }, { folder: "A" }, { folder: "AB" }, { folder: "" },
  ]);
  assert.deepEqual(children.get(""), ["A", "AB", "B"]);
  assert.deepEqual(children.get("A"), ["A/2", "A/10"]);
  assert.deepEqual(children.get("B"), ["B/2"]);
  assert.deepEqual(children.get("A/2"), ["A/2/Notes"]);
  assert.equal(counts.get("A"), 2);
  assert.equal(counts.get("A/2"), 1);
  assert.equal(counts.get(""), 4);
});

it("keeps repeated names distinct in the navigation path", () => {
  assert.deepEqual(folderTrail(""), []);
  assert.deepEqual(folderTrail("A/A"), [{ name: "A", path: "A" }, { name: "A", path: "A/A" }]);
});
