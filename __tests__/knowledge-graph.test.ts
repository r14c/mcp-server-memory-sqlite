import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { promises as fs } from "fs";
import { DatabaseSync } from "node:sqlite";
import path from "path";
import { fileURLToPath } from "url";
import { KnowledgeGraphManager, Entity, Relation, KnowledgeGraph } from "../index.js";

describe("KnowledgeGraphManager", () => {
  let manager: KnowledgeGraphManager;
  let testFilePath: string;

  beforeEach(async () => {
    // Create a temporary test database path
    testFilePath = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      `test-memory-${Date.now()}.db`,
    );
    manager = await KnowledgeGraphManager.open(testFilePath);
  });

  afterEach(async () => {
    // Close the database and clean up the test file
    try {
      manager.close();
    } catch (error) {
      // Ignore errors if the manager was not created
    }
    try {
      await fs.unlink(testFilePath);
    } catch (error) {
      // Ignore errors if file doesn't exist
    }
  });

  describe("createEntities", () => {
    it("should create new entities", async () => {
      const entities: Entity[] = [
        { name: "Alice", entityType: "person", observations: ["works at Acme Corp"] },
        { name: "Bob", entityType: "person", observations: ["likes programming"] },
      ];

      const newEntities = await manager.createEntities(entities);
      expect(newEntities).toHaveLength(2);
      expect(newEntities).toEqual(entities);

      const graph = await manager.readGraph();
      expect(graph.entities).toHaveLength(2);
    });

    it("should not create duplicate entities", async () => {
      const entities: Entity[] = [
        { name: "Alice", entityType: "person", observations: ["works at Acme Corp"] },
      ];

      await manager.createEntities(entities);
      const newEntities = await manager.createEntities(entities);

      expect(newEntities).toHaveLength(0);

      const graph = await manager.readGraph();
      expect(graph.entities).toHaveLength(1);
    });

    it("should handle empty entity arrays", async () => {
      const newEntities = await manager.createEntities([]);
      expect(newEntities).toHaveLength(0);
    });
  });

  describe("createRelations", () => {
    it("should create new relations", async () => {
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: [] },
        { name: "Bob", entityType: "person", observations: [] },
      ]);

      const relations: Relation[] = [{ from: "Alice", to: "Bob", relationType: "knows" }];

      const newRelations = await manager.createRelations(relations);
      expect(newRelations).toHaveLength(1);
      expect(newRelations).toEqual(relations);

      const graph = await manager.readGraph();
      expect(graph.relations).toHaveLength(1);
    });

    it("should not create duplicate relations", async () => {
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: [] },
        { name: "Bob", entityType: "person", observations: [] },
      ]);

      const relations: Relation[] = [{ from: "Alice", to: "Bob", relationType: "knows" }];

      await manager.createRelations(relations);
      const newRelations = await manager.createRelations(relations);

      expect(newRelations).toHaveLength(0);

      const graph = await manager.readGraph();
      expect(graph.relations).toHaveLength(1);
    });

    it("should handle empty relation arrays", async () => {
      const newRelations = await manager.createRelations([]);
      expect(newRelations).toHaveLength(0);
    });
  });

  describe("addObservations", () => {
    it("should add observations to existing entities", async () => {
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: ["works at Acme Corp"] },
      ]);

      const results = await manager.addObservations([
        { entityName: "Alice", contents: ["likes coffee", "has a dog"] },
      ]);

      expect(results).toHaveLength(1);
      expect(results[0].entityName).toBe("Alice");
      expect(results[0].addedObservations).toHaveLength(2);

      const graph = await manager.readGraph();
      const alice = graph.entities.find((e) => e.name === "Alice");
      expect(alice?.observations).toHaveLength(3);
    });

    it("should not add duplicate observations", async () => {
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: ["works at Acme Corp"] },
      ]);

      await manager.addObservations([{ entityName: "Alice", contents: ["likes coffee"] }]);

      const results = await manager.addObservations([
        { entityName: "Alice", contents: ["likes coffee", "has a dog"] },
      ]);

      expect(results[0].addedObservations).toHaveLength(1);
      expect(results[0].addedObservations).toContain("has a dog");

      const graph = await manager.readGraph();
      const alice = graph.entities.find((e) => e.name === "Alice");
      expect(alice?.observations).toHaveLength(3);
    });

    it("should throw error for non-existent entity", async () => {
      await expect(
        manager.addObservations([{ entityName: "NonExistent", contents: ["some observation"] }]),
      ).rejects.toThrow("Entity with name NonExistent not found");
    });
  });

  describe("deleteEntities", () => {
    it("should delete entities", async () => {
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: [] },
        { name: "Bob", entityType: "person", observations: [] },
      ]);

      await manager.deleteEntities(["Alice"]);

      const graph = await manager.readGraph();
      expect(graph.entities).toHaveLength(1);
      expect(graph.entities[0].name).toBe("Bob");
    });

    it("should cascade delete relations when deleting entities", async () => {
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: [] },
        { name: "Bob", entityType: "person", observations: [] },
        { name: "Charlie", entityType: "person", observations: [] },
      ]);

      await manager.createRelations([
        { from: "Alice", to: "Bob", relationType: "knows" },
        { from: "Bob", to: "Charlie", relationType: "knows" },
      ]);

      await manager.deleteEntities(["Bob"]);

      const graph = await manager.readGraph();
      expect(graph.entities).toHaveLength(2);
      expect(graph.relations).toHaveLength(0);
    });

    it("should handle deleting non-existent entities", async () => {
      await manager.deleteEntities(["NonExistent"]);
      const graph = await manager.readGraph();
      expect(graph.entities).toHaveLength(0);
    });

    // Deleting stays idempotent, but the result says what actually matched:
    // upstream reports success either way, which makes a typo look like a
    // completed deletion.
    it("should report the canonical names it actually deleted", async () => {
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: [] },
        { name: "Bob", entityType: "person", observations: [] },
      ]);

      const deleted = await manager.deleteEntities(["alice", "Ghost", "Bob"]);

      expect(deleted).toEqual([{ entityName: "Alice" }, { entityName: "Bob" }]);
    });

    it("should report nothing when the name does not exist", async () => {
      expect(await manager.deleteEntities(["Ghost"])).toEqual([]);
    });
  });

  describe("deleteObservations", () => {
    it("should delete observations from entities", async () => {
      await manager.createEntities([
        {
          name: "Alice",
          entityType: "person",
          observations: ["works at Acme Corp", "likes coffee"],
        },
      ]);

      await manager.deleteObservations([{ entityName: "Alice", observations: ["likes coffee"] }]);

      const graph = await manager.readGraph();
      const alice = graph.entities.find((e) => e.name === "Alice");
      expect(alice?.observations).toHaveLength(1);
      expect(alice?.observations).toContain("works at Acme Corp");
    });

    it("should handle deleting from non-existent entities", async () => {
      await manager.deleteObservations([
        { entityName: "NonExistent", observations: ["some observation"] },
      ]);
      // Should not throw error
      const graph = await manager.readGraph();
      expect(graph.entities).toHaveLength(0);
    });

    it("should report which requested observations matched", async () => {
      await manager.createEntities([
        {
          name: "Alice",
          entityType: "person",
          observations: ["works at Acme Corp", "likes coffee"],
        },
      ]);

      const results = await manager.deleteObservations([
        { entityName: "Alice", observations: ["likes coffee", "never existed"] },
      ]);

      expect(results).toEqual([{ entityName: "Alice", deletedObservations: ["likes coffee"] }]);
    });

    it("should echo the requested name for a non-existent entity", async () => {
      const results = await manager.deleteObservations([
        { entityName: "Ghost", observations: ["anything"] },
      ]);

      expect(results).toEqual([{ entityName: "Ghost", deletedObservations: [] }]);
    });

    it("should resolve the entity name case-insensitively", async () => {
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: ["likes coffee"] },
      ]);

      const results = await manager.deleteObservations([
        { entityName: "alice", observations: ["likes coffee"] },
      ]);

      expect(results).toEqual([{ entityName: "Alice", deletedObservations: ["likes coffee"] }]);
    });

    it("should keep the search index in step with deletions", async () => {
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: ["needle in a haystack"] },
      ]);

      await manager.deleteObservations([
        { entityName: "Alice", observations: ["needle in a haystack"] },
      ]);

      expect((await manager.searchNodes("needle")).entities).toHaveLength(0);
    });
  });

  describe("deleteRelations", () => {
    it("should delete specific relations", async () => {
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: [] },
        { name: "Bob", entityType: "person", observations: [] },
      ]);

      await manager.createRelations([
        { from: "Alice", to: "Bob", relationType: "knows" },
        { from: "Alice", to: "Bob", relationType: "works_with" },
      ]);

      await manager.deleteRelations([{ from: "Alice", to: "Bob", relationType: "knows" }]);

      const graph = await manager.readGraph();
      expect(graph.relations).toHaveLength(1);
      expect(graph.relations[0].relationType).toBe("works_with");
    });

    it("should report the relations it actually deleted", async () => {
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: [] },
        { name: "Bob", entityType: "person", observations: [] },
      ]);
      await manager.createRelations([{ from: "Alice", to: "Bob", relationType: "knows" }]);

      const deleted = await manager.deleteRelations([
        { from: "alice", to: "Bob", relationType: "knows" },
        { from: "Alice", to: "Bob", relationType: "never existed" },
      ]);

      // Only the matched edge is reported, and with canonical endpoint casing.
      expect(deleted).toEqual([{ from: "Alice", to: "Bob", relationType: "knows" }]);
    });

    it("should not report the materialized inverse as a separate deletion", async () => {
      await manager.createEntities([
        { name: "Child", entityType: "thing", observations: [] },
        { name: "Parent", entityType: "thing", observations: [] },
      ]);
      await manager.createRelations([{ from: "Child", to: "Parent", relationType: "part_of" }]);

      const deleted = await manager.deleteRelations([
        { from: "Child", to: "Parent", relationType: "part_of" },
      ]);

      expect(deleted).toEqual([{ from: "Child", to: "Parent", relationType: "part_of" }]);
      expect((await manager.readGraph()).relations).toHaveLength(0);
    });
  });

  describe("updateObservations", () => {
    it("should replace an observation in place, keeping created_at and bumping updated_at", async () => {
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: ["status: TODO"] },
      ]);
      const beforeDb = new DatabaseSync(testFilePath, { readOnly: true });
      const before = beforeDb
        .prepare("SELECT content, created_at, updated_at FROM observations")
        .get();
      beforeDb.close();
      // Timestamps are ISO-8601 with millisecond resolution; give the edit a
      // later millisecond so a strict inequality is meaningful rather than
      // racing the clock.
      await new Promise((resolve) => setTimeout(resolve, 5));

      const results = await manager.updateObservations([
        { entityName: "Alice", match: "status: TODO", replacement: "status: DONE" },
      ]);

      const db = new DatabaseSync(testFilePath, { readOnly: true });
      const after = db.prepare("SELECT content, created_at, updated_at FROM observations").get();
      const count = db.prepare("SELECT COUNT(*) AS n FROM observations").get();
      db.close();

      expect(results).toEqual([{ entityName: "Alice", updatedObservations: ["status: DONE"] }]);
      // One row, updated rather than deleted and re-inserted.
      expect(count).toMatchObject({ n: 1 });
      expect(after.content).toBe("status: DONE");
      expect(after.created_at).toBe(before.created_at);
      expect(new Date(String(after.updated_at)).getTime()).toBeGreaterThan(
        new Date(String(before.updated_at)).getTime(),
      );
    });

    it("should move the search index to the new text", async () => {
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: ["status: TODO"] },
      ]);

      await manager.updateObservations([
        { entityName: "Alice", match: "status: TODO", replacement: "status: DONE" },
      ]);

      expect((await manager.searchNodes("status: DONE")).entities.map((e) => e.name)).toEqual([
        "Alice",
      ]);
      expect((await manager.searchNodes("status: TODO")).entities).toHaveLength(0);
    });

    it("should fail loudly when the match is absent", async () => {
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: ["status: TODO"] },
      ]);

      await expect(
        manager.updateObservations([
          { entityName: "Alice", match: "status: TYPO", replacement: "status: DONE" },
        ]),
      ).rejects.toThrow("Observation not found on Alice: status: TYPO");
    });

    it("should fail loudly when the entity does not exist", async () => {
      await expect(
        manager.updateObservations([
          { entityName: "Ghost", match: "anything", replacement: "something" },
        ]),
      ).rejects.toThrow("Entity with name Ghost not found");
    });

    it("should refuse to collide with an existing observation", async () => {
      await manager.createEntities([
        {
          name: "Alice",
          entityType: "person",
          observations: ["status: TODO", "status: DONE"],
        },
      ]);

      await expect(
        manager.updateObservations([
          { entityName: "Alice", match: "status: TODO", replacement: "status: DONE" },
        ]),
      ).rejects.toThrow("Observation already exists on Alice: status: DONE");

      const alice = (await manager.readGraph()).entities[0];
      expect(alice.observations).toEqual(["status: TODO", "status: DONE"]);
    });

    it("should refuse a replacement identical to the match instead of reporting a no-op edit", async () => {
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: ["status: TODO"] },
      ]);

      await expect(
        manager.updateObservations([
          { entityName: "Alice", match: "status: TODO", replacement: "status: TODO" },
        ]),
      ).rejects.toThrow("Observation on Alice already has that content: status: TODO");
    });

    it("should apply a batch atomically", async () => {
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: ["status: TODO"] },
        { name: "Bob", entityType: "person", observations: ["status: TODO"] },
      ]);

      await expect(
        manager.updateObservations([
          { entityName: "Alice", match: "status: TODO", replacement: "status: DONE" },
          { entityName: "Bob", match: "status: TYPO", replacement: "status: DONE" },
        ]),
      ).rejects.toThrow("Observation not found on Bob");

      // The first update in the batch is rolled back with the rest.
      for (const entity of (await manager.readGraph()).entities) {
        expect(entity.observations).toEqual(["status: TODO"]);
      }
    });
  });

  describe("readGraph", () => {
    it("should return empty graph when file does not exist", async () => {
      const graph = await manager.readGraph();
      expect(graph.entities).toHaveLength(0);
      expect(graph.relations).toHaveLength(0);
    });

    it("should return complete graph with entities and relations", async () => {
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: ["works at Acme Corp"] },
      ]);

      await manager.createRelations([{ from: "Alice", to: "Alice", relationType: "self" }]);

      const graph = await manager.readGraph();
      expect(graph.entities).toHaveLength(1);
      expect(graph.relations).toHaveLength(1);
    });

    it("should report an empty frontier, since every endpoint is loaded", async () => {
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: [] },
        { name: "Bob", entityType: "person", observations: [] },
      ]);
      await manager.createRelations([{ from: "Alice", to: "Bob", relationType: "knows" }]);

      const graph = await manager.readGraph();

      // No endpoint can be missing from `entities`, so there is nothing to add.
      expect(graph.neighbors).toEqual([]);
    });
  });

  describe("listEntities", () => {
    it("should return an empty list when there are no entities", async () => {
      expect(await manager.listEntities()).toEqual([]);
    });

    it("should return name and entityType only, ordered by name", async () => {
      await manager.createEntities([
        { name: "Bob", entityType: "person", observations: ["likes programming"] },
        { name: "Alice", entityType: "person", observations: [] },
      ]);
      await manager.createRelations([{ from: "Alice", to: "Bob", relationType: "knows" }]);

      const entities = await manager.listEntities();

      expect(entities).toEqual([
        { name: "Alice", entityType: "person" },
        { name: "Bob", entityType: "person" },
      ]);
      expect(entities[0]).not.toHaveProperty("observations");
    });

    it("should order case-insensitively, matching the NOCASE entity identity", async () => {
      await manager.createEntities([
        { name: "bob", entityType: "person", observations: [] },
        { name: "Alice", entityType: "person", observations: [] },
        { name: "Charlie", entityType: "person", observations: [] },
      ]);

      // A BINARY sort would put `bob` last, disagreeing with the case-insensitive
      // identity the rest of the graph uses.
      expect((await manager.listEntities()).map(({ name }) => name)).toEqual([
        "Alice",
        "bob",
        "Charlie",
      ]);
    });

    it("should reflect a delete", async () => {
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: [] },
        { name: "Bob", entityType: "person", observations: [] },
      ]);

      await manager.deleteEntities(["Alice"]);

      expect(await manager.listEntities()).toEqual([{ name: "Bob", entityType: "person" }]);
    });
  });

  describe("searchNodes", () => {
    beforeEach(async () => {
      await manager.createEntities([
        {
          name: "Alice",
          entityType: "person",
          observations: ["works at Acme Corp", "likes programming"],
        },
        { name: "Bob", entityType: "person", observations: ["works at TechCo"] },
        { name: "Acme Corp", entityType: "company", observations: ["tech company"] },
      ]);

      await manager.createRelations([
        { from: "Alice", to: "Acme Corp", relationType: "works_at" },
        { from: "Bob", to: "Acme Corp", relationType: "competitor" },
      ]);
    });

    it("should search by entity name", async () => {
      const result = await manager.searchNodes("Alice");
      expect(result.entities).toHaveLength(1);
      expect(result.entities[0].name).toBe("Alice");
    });

    it("should search by entity type", async () => {
      const result = await manager.searchNodes("company");
      expect(result.entities).toHaveLength(1);
      expect(result.entities[0].name).toBe("Acme Corp");
    });

    it("should search by observation content", async () => {
      const result = await manager.searchNodes("programming");
      expect(result.entities).toHaveLength(1);
      expect(result.entities[0].name).toBe("Alice");
    });

    it("should be case insensitive", async () => {
      const result = await manager.searchNodes("ALICE");
      expect(result.entities).toHaveLength(1);
      expect(result.entities[0].name).toBe("Alice");
    });

    it("should include relations where at least one endpoint matches", async () => {
      const result = await manager.searchNodes("Acme");
      expect(result.entities).toHaveLength(2); // Alice and Acme Corp
      // Both relations included: Alice → Acme Corp (Alice matched) and Bob → Acme Corp (Acme Corp matched)
      expect(result.relations).toHaveLength(2);
    });

    it("should include outgoing relations to unmatched entities", async () => {
      const result = await manager.searchNodes("Alice");
      expect(result.entities).toHaveLength(1);
      // Alice → Acme Corp relation included because Alice is the source
      expect(result.relations).toHaveLength(1);
      expect(result.relations[0].from).toBe("Alice");
      expect(result.relations[0].to).toBe("Acme Corp");
    });

    it("should return empty graph for no matches", async () => {
      const result = await manager.searchNodes("NonExistent");
      expect(result.entities).toHaveLength(0);
      expect(result.relations).toHaveLength(0);
    });

    it("should return the far endpoints of matched relations as neighbors", async () => {
      const result = await manager.searchNodes("Alice");

      expect(result.entities.map((e) => e.name)).toEqual(["Alice"]);
      // Acme Corp does not match the query; it is reachable through the edge.
      expect(result.neighbors.map((e) => e.name)).toEqual(["Acme Corp"]);
    });
  });

  describe("search index", () => {
    it("keeps the FTS index in sync with mutations", async () => {
      await manager.createEntities([
        { name: "Delta", entityType: "person", observations: ["flies delta airlines"] },
      ]);
      expect((await manager.searchNodes("delta")).entities.map((e) => e.name)).toEqual(["Delta"]);

      // New observation on an existing entity becomes searchable
      await manager.addObservations([{ entityName: "Delta", contents: ["likes sqlite"] }]);
      expect((await manager.searchNodes("sqlite")).entities.map((e) => e.name)).toEqual(["Delta"]);

      // Deleted observation stops matching
      await manager.deleteObservations([{ entityName: "Delta", observations: ["likes sqlite"] }]);
      expect((await manager.searchNodes("sqlite")).entities).toHaveLength(0);

      // Deleted entity (cascading its observations) stops matching
      await manager.deleteEntities(["Delta"]);
      expect((await manager.searchNodes("Delta")).entities).toHaveLength(0);
    });

    it("matches entity types and names that only appear in the index, not the data", async () => {
      await manager.createEntities([{ name: "Echo", entityType: "server", observations: [] }]);
      // entityType match via the entity row (content '')
      expect((await manager.searchNodes("serv")).entities.map((e) => e.name)).toEqual(["Echo"]);
    });

    it("does not duplicate search index rows on reopen (one-time backfill)", async () => {
      await manager.createEntities([
        { name: "Foxtrot", entityType: "person", observations: ["first", "second"] },
      ]);

      // Reopen the same database: backfill must not run again
      const manager2 = await KnowledgeGraphManager.open(testFilePath);
      const db = new DatabaseSync(testFilePath, { readOnly: true });
      // 1 entity row (content '') + 2 observation rows
      expect(db.prepare("SELECT count(*) c FROM search_index").get().c).toBe(3);
      db.close();

      expect((await manager2.searchNodes("second")).entities.map((e) => e.name)).toEqual([
        "Foxtrot",
      ]);
      manager2.close();
    });

    it("populates the search index from a legacy JSONL import", async () => {
      const base = path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        `test-legacy-search-${Date.now()}`,
      );
      const jsonlPath = `${base}.jsonl`;
      const dbPath = `${base}.db`;

      await fs.writeFile(
        jsonlPath,
        [
          JSON.stringify({
            type: "entity",
            name: "Golf",
            entityType: "person",
            observations: ["plays golf"],
          }),
        ].join("\n"),
      );

      const importManager = await KnowledgeGraphManager.open(dbPath);
      const result = await importManager.searchNodes("golf");
      expect(result.entities.map((e) => e.name)).toEqual(["Golf"]);

      importManager.close();
      await fs.unlink(dbPath);
      await fs.unlink(jsonlPath);
    });

    it("uses the FTS index fast path (no LIKE fallback on normal queries)", async () => {
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: ["works at Acme Corp"] },
      ]);
      // The LIKE fallback logs an error to stderr when the FTS path fails, so
      // a clean search proves the MATCH query actually ran.
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const result = await manager.searchNodes("alice");
        expect(result.entities.map((e) => e.name)).toEqual(["Alice"]);
        expect(spy).not.toHaveBeenCalled();
      } finally {
        spy.mockRestore();
      }
    });

    it("falls back to LIKE for queries shorter than 3 characters", async () => {
      await manager.createEntities([{ name: "Alice", entityType: "person", observations: [] }]);
      // Two characters is below the trigram minimum, so the LIKE path runs.
      const result = await manager.searchNodes("al");
      expect(result.entities.map((e) => e.name)).toEqual(["Alice"]);
    });

    it("keeps an entity searchable by type when an empty observation is deleted", async () => {
      await manager.createEntities([{ name: "Hotel", entityType: "lodging", observations: [""] }]);
      expect((await manager.searchNodes("lodg")).entities.map((e) => e.name)).toEqual(["Hotel"]);

      await manager.deleteObservations([{ entityName: "Hotel", observations: [""] }]);
      // The entity discriminator row (kind='entity') must survive the
      // observation-row delete; without the kind column this over-deletes.
      expect((await manager.searchNodes("lodg")).entities.map((e) => e.name)).toEqual(["Hotel"]);
      expect((await manager.searchNodes("Hotel")).entities.map((e) => e.name)).toEqual(["Hotel"]);
    });

    it("backfills the search index when opening a pre-search-index database", async () => {
      const oldPath = path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        `test-old-schema-${Date.now()}.db`,
      );
      // Build an old-style database: same tables and data, but no search_index
      // and user_version 0 (as produced by the pre-index version of this code).
      const db = new DatabaseSync(oldPath);
      db.exec(`
        CREATE TABLE entities (name TEXT PRIMARY KEY, entityType TEXT NOT NULL);
        CREATE TABLE observations (entityName TEXT NOT NULL REFERENCES entities(name) ON DELETE CASCADE, content TEXT NOT NULL, PRIMARY KEY (entityName, content));
        CREATE TABLE relations ("from" TEXT NOT NULL, "to" TEXT NOT NULL, relationType TEXT NOT NULL, PRIMARY KEY ("from", "to", relationType));
        INSERT INTO entities VALUES ('Alice','person'),('Acme Corp','company');
        INSERT INTO observations VALUES ('Alice','works at Acme Corp'),('Alice','likes programming'),('Acme Corp','tech company');
        INSERT INTO relations VALUES ('Alice','Acme Corp','works_at');
      `);
      db.close();

      const reopened = await KnowledgeGraphManager.open(oldPath);
      const result = await reopened.searchNodes("programming");
      expect(result.entities.map((e) => e.name)).toEqual(["Alice"]);
      reopened.close();

      const db2 = new DatabaseSync(oldPath, { readOnly: true });
      // All migrations are recorded, proving the pre-search-index database
      // was upgraded in place (the backfill that populated search_index ran).
      const applied = db2.prepare("SELECT name FROM schema_migrations ORDER BY name").all();
      expect(applied.map((r) => r.name)).toEqual([
        "001_initial_schema.ts",
        "002_add_timestamps.ts",
        "003_add_provenance.ts",
        "004_nocase_entity_identity.ts",
        "005_relation_foreign_keys.ts",
        "006_deferred_relation_foreign_keys.ts",
      ]);
      // 2 entity rows + 3 observation rows
      expect(db2.prepare("SELECT count(*) c FROM search_index").get().c).toBe(5);
      db2.close();
      await fs.unlink(oldPath);
      // A read-only connection never owns the WAL, so it leaves the -wal/-shm
      // sidecars behind when it is the last connection to close; clean them up.
      await fs.rm(`${oldPath}-wal`, { force: true });
      await fs.rm(`${oldPath}-shm`, { force: true });
    });
  });

  describe("openNodes", () => {
    beforeEach(async () => {
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: [] },
        { name: "Bob", entityType: "person", observations: [] },
        { name: "Charlie", entityType: "person", observations: [] },
      ]);

      await manager.createRelations([
        { from: "Alice", to: "Bob", relationType: "knows" },
        { from: "Bob", to: "Charlie", relationType: "knows" },
      ]);
    });

    it("should open specific nodes by name", async () => {
      const result = await manager.openNodes(["Alice", "Bob"]);
      expect(result.entities).toHaveLength(2);
      expect(result.entities.map((e) => e.name)).toContain("Alice");
      expect(result.entities.map((e) => e.name)).toContain("Bob");
    });

    it("should include all relations connected to opened nodes", async () => {
      const result = await manager.openNodes(["Alice", "Bob"]);
      // Alice → Bob (both endpoints opened) and Bob → Charlie (Bob is opened)
      expect(result.relations).toHaveLength(2);
      expect(result.relations.some((r) => r.from === "Alice" && r.to === "Bob")).toBe(true);
      expect(result.relations.some((r) => r.from === "Bob" && r.to === "Charlie")).toBe(true);
    });

    it("should include relations connected to opened nodes", async () => {
      const result = await manager.openNodes(["Bob"]);
      // Bob has two relations: Alice → Bob and Bob → Charlie
      expect(result.relations).toHaveLength(2);
      expect(result.relations.some((r) => r.from === "Alice" && r.to === "Bob")).toBe(true);
      expect(result.relations.some((r) => r.from === "Bob" && r.to === "Charlie")).toBe(true);
    });

    it("should include outgoing relations to nodes not in the open set", async () => {
      // This is the core bug fix for #3137: open_nodes should return
      // relations FROM the opened node, even if the target is not opened
      const result = await manager.openNodes(["Alice"]);
      expect(result.entities).toHaveLength(1);
      expect(result.entities[0].name).toBe("Alice");
      // Alice → Bob relation is included because Alice is opened
      expect(result.relations).toHaveLength(1);
      expect(result.relations[0].from).toBe("Alice");
      expect(result.relations[0].to).toBe("Bob");
    });

    it("should include incoming relations from nodes not in the open set", async () => {
      const result = await manager.openNodes(["Charlie"]);
      expect(result.entities).toHaveLength(1);
      // Bob → Charlie relation is included because Charlie is opened
      expect(result.relations).toHaveLength(1);
      expect(result.relations[0].from).toBe("Bob");
      expect(result.relations[0].to).toBe("Charlie");
    });

    it("should handle opening non-existent nodes", async () => {
      const result = await manager.openNodes(["NonExistent"]);
      expect(result.entities).toHaveLength(0);
    });

    it("should handle empty node list", async () => {
      const result = await manager.openNodes([]);
      expect(result.entities).toHaveLength(0);
      expect(result.relations).toHaveLength(0);
      expect(result.neighbors).toHaveLength(0);
    });

    // Following a relation used to need a second call: the response carried the
    // edge but not the node it pointed at. Neighbors close that gap.
    it("should return the far endpoints of its relations as neighbors", async () => {
      const result = await manager.openNodes(["Alice"]);

      expect(result.entities.map((e) => e.name)).toEqual(["Alice"]);
      expect(result.neighbors.map((e) => e.name)).toEqual(["Bob"]);
    });

    it("should omit neighbors that were opened themselves", async () => {
      const result = await manager.openNodes(["Alice", "Bob"]);

      // Bob is requested; only Charlie is beyond the opened set.
      expect(result.neighbors.map((e) => e.name)).toEqual(["Charlie"]);
    });

    it("should return no neighbors when the result set is closed", async () => {
      const result = await manager.openNodes(["Alice", "Bob", "Charlie"]);

      expect(result.neighbors).toEqual([]);
    });

    it("should collect distinct neighbors in rowid order rather than relation order", async () => {
      // Relations name Charlie before Bob, and Bob is reached twice, so the
      // frontier has to dedupe and then order by rowid (Bob, Charlie) rather
      // than by the order the edges were written.
      await manager.createRelations([
        { from: "Alice", to: "Charlie", relationType: "knows" },
        { from: "Alice", to: "Bob", relationType: "works_with" },
      ]);

      const result = await manager.openNodes(["Alice"]);

      expect(result.relations).toHaveLength(3);
      expect(result.neighbors.map((e) => e.name)).toEqual(["Bob", "Charlie"]);
    });

    it("should carry neighbor observations, not just names", async () => {
      await manager.createEntities([
        { name: "Card", entityType: "card", observations: ["status: TODO"] },
      ]);
      await manager.createRelations([{ from: "Alice", to: "Card", relationType: "owns" }]);

      const result = await manager.openNodes(["Alice"]);

      const card = result.neighbors.find((entity) => entity.name === "Card");
      expect(card?.observations).toEqual(["status: TODO"]);
    });
  });

  describe("file persistence", () => {
    it("should persist data across manager instances", async () => {
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: ["persistent data"] },
      ]);

      // Create new manager instance with same file path
      const manager2 = await KnowledgeGraphManager.open(testFilePath);
      const graph = await manager2.readGraph();

      expect(graph.entities).toHaveLength(1);
      expect(graph.entities[0].name).toBe("Alice");
      manager2.close();
    });

    it("should store data in SQLite tables", async () => {
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: ["works at Acme Corp"] },
      ]);
      await manager.createRelations([{ from: "Alice", to: "Alice", relationType: "self" }]);

      // Read the database directly
      const db = new DatabaseSync(testFilePath, { readOnly: true });
      const entities = db.prepare("SELECT * FROM entities").all();
      const observations = db.prepare("SELECT * FROM observations").all();
      const relations = db.prepare("SELECT * FROM relations").all();
      db.close();

      expect(entities).toHaveLength(1);
      expect(entities[0]).toMatchObject({ name: "Alice", entityType: "person" });
      expect(observations).toHaveLength(1);
      expect(observations[0]).toMatchObject({ entityName: "Alice", content: "works at Acme Corp" });
      expect(relations).toHaveLength(1);
      expect(relations[0]).toMatchObject({ from: "Alice", to: "Alice", relationType: "self" });
    });

    it("should strip type field from entities when loading from file", async () => {
      // Create entities and relations. The old JSONL format stored a `type`
      // field on disk; SQLite never does, so reloading must not leak it.
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: ["test observation"] },
        { name: "Bob", entityType: "person", observations: [] },
      ]);
      await manager.createRelations([{ from: "Alice", to: "Bob", relationType: "knows" }]);

      // Create new manager instance to force reload from the database
      const manager2 = await KnowledgeGraphManager.open(testFilePath);
      const graph = await manager2.readGraph();

      // Verify loaded entities don't have type field
      expect(graph.entities).toHaveLength(2);
      graph.entities.forEach((entity) => {
        expect(entity).not.toHaveProperty("type");
        expect(entity).toHaveProperty("name");
        expect(entity).toHaveProperty("entityType");
        expect(entity).toHaveProperty("observations");
      });

      // Verify loaded relations don't have type field
      expect(graph.relations).toHaveLength(1);
      graph.relations.forEach((relation) => {
        expect(relation).not.toHaveProperty("type");
        expect(relation).toHaveProperty("from");
        expect(relation).toHaveProperty("to");
        expect(relation).toHaveProperty("relationType");
      });
      manager2.close();
    });

    it("should strip type field from searchNodes results", async () => {
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: ["works at Acme"] },
      ]);
      await manager.createRelations([{ from: "Alice", to: "Alice", relationType: "self" }]);

      // Create new manager instance to force reload from file
      const manager2 = await KnowledgeGraphManager.open(testFilePath);
      const result = await manager2.searchNodes("Alice");

      // Verify search results don't have type field
      expect(result.entities).toHaveLength(1);
      expect(result.entities[0]).not.toHaveProperty("type");
      expect(result.entities[0].name).toBe("Alice");

      expect(result.relations).toHaveLength(1);
      expect(result.relations[0]).not.toHaveProperty("type");
      expect(result.relations[0].from).toBe("Alice");
      manager2.close();
    });

    it("should strip type field from openNodes results", async () => {
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: [] },
        { name: "Bob", entityType: "person", observations: [] },
      ]);
      await manager.createRelations([{ from: "Alice", to: "Bob", relationType: "knows" }]);

      // Create new manager instance to force reload from file
      const manager2 = await KnowledgeGraphManager.open(testFilePath);
      const result = await manager2.openNodes(["Alice", "Bob"]);

      // Verify open results don't have type field
      expect(result.entities).toHaveLength(2);
      result.entities.forEach((entity) => {
        expect(entity).not.toHaveProperty("type");
      });

      expect(result.relations).toHaveLength(1);
      expect(result.relations[0]).not.toHaveProperty("type");
      manager2.close();
    });
  });

  describe("boot vacuum", () => {
    it("reclaims free pages left by deletes when the database is reopened", async () => {
      // Bloat the database so the deletes free whole pages (a small store's
      // rows share pages, so deleting a few leaves the freelist empty).
      await manager.createEntities(
        Array.from({ length: 10 }, (_, i) => ({
          name: `VacuumMe${i}`,
          entityType: "person",
          observations: [String(i).repeat(2000)],
        })),
      );
      await manager.createEntities([
        { name: "KeepMe", entityType: "person", observations: ["survives the vacuum"] },
      ]);
      await manager.deleteEntities(Array.from({ length: 10 }, (_, i) => `VacuumMe${i}`));
      manager.close();

      // Before the reopen, the deleted entities' pages sit on the freelist.
      const before = new DatabaseSync(testFilePath, { readOnly: true });
      const freelistBefore = before.prepare("PRAGMA freelist_count").get().freelist_count;
      before.close();
      expect(freelistBefore).toBeGreaterThan(0);

      // Reopening runs the boot vacuum, draining the freelist...
      const reopened = await KnowledgeGraphManager.open(testFilePath);
      const graph = await reopened.readGraph();
      expect(graph.entities.map((e) => e.name)).toEqual(["KeepMe"]);
      reopened.close();

      // ...while the surviving data is intact.
      const after = new DatabaseSync(testFilePath, { readOnly: true });
      const freelistAfter = after.prepare("PRAGMA freelist_count").get().freelist_count;
      const keepCount = after.prepare("SELECT count(*) c FROM entities").get().c;
      after.close();
      expect(freelistAfter).toBe(0);
      expect(keepCount).toBe(1);
    });
  });

  describe("provenance", () => {
    it("stamps source/session from the MCP layer onto created rows", async () => {
      await manager.createEntities(
        [{ name: "Alice", entityType: "person", observations: ["hello"] }],
        { source: "test-client", session: "sess-1" },
      );
      await manager.createRelations([{ from: "Alice", to: "Alice", relationType: "self" }], {
        source: "test-client",
        session: "sess-1",
      });

      const db = new DatabaseSync(testFilePath, { readOnly: true });
      const entity = db.prepare("SELECT source, session FROM entities WHERE name = 'Alice'").get();
      const relation = db.prepare("SELECT source, session FROM relations LIMIT 1").get();
      const observation = db.prepare("SELECT source, session FROM observations LIMIT 1").get();
      db.close();

      expect(entity).toMatchObject({ source: "test-client", session: "sess-1" });
      expect(relation).toMatchObject({ source: "test-client", session: "sess-1" });
      expect(observation).toMatchObject({ source: "test-client", session: "sess-1" });
    });

    it("leaves source/session NULL when no provenance is provided", async () => {
      await manager.createEntities([{ name: "Bob", entityType: "person", observations: [] }]);

      const db = new DatabaseSync(testFilePath, { readOnly: true });
      const row = db.prepare("SELECT source, session FROM entities WHERE name = 'Bob'").get();
      db.close();

      expect(row.source).toBeNull();
      expect(row.session).toBeNull();
    });
  });

  describe("observation serialization", () => {
    function observationRow(content: string): { created_at: string; updated_at: string } {
      const db = new DatabaseSync(testFilePath, { readOnly: true });
      const row = db
        .prepare("SELECT created_at, updated_at FROM observations WHERE content = ?")
        .get(content);
      db.close();
      return row as { created_at: string; updated_at: string };
    }

    it("prefixes each observation with its created_at and updated_at on a timestamped read", async () => {
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: ["works at Acme Corp"] },
      ]);
      const row = observationRow("works at Acme Corp");
      const serialized = `---\ncreated: ${row.created_at}\nupdated: ${row.updated_at}\n---\nworks at Acme Corp`;

      const reads = [
        await manager.readGraph({ observationTimestamps: true }),
        await manager.searchNodes("Acme", { observationTimestamps: true }),
        await manager.openNodes(["Alice"], { observationTimestamps: true }),
      ];

      for (const graph of reads) {
        expect(graph.entities[0].observations).toEqual([serialized]);
      }
    });

    it("leaves the bare read untouched, so the web UI edits content and not provenance", async () => {
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: ["works at Acme Corp"] },
      ]);

      expect((await manager.readGraph()).entities[0].observations).toEqual(["works at Acme Corp"]);
      expect((await manager.searchNodes("Acme")).entities[0].observations).toEqual([
        "works at Acme Corp",
      ]);
      expect((await manager.openNodes(["Alice"])).entities[0].observations).toEqual([
        "works at Acme Corp",
      ]);
    });

    it("serializes the updated_at an in-place edit moved", async () => {
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: ["status: TODO"] },
      ]);
      await new Promise((resolve) => setTimeout(resolve, 5));
      await manager.updateObservations([
        { entityName: "Alice", match: "status: TODO", replacement: "status: DONE" },
      ]);
      const row = observationRow("status: DONE");

      const [serialized] = (await manager.openNodes(["Alice"], { observationTimestamps: true }))
        .entities[0].observations;

      expect(serialized).toBe(
        `---\ncreated: ${row.created_at}\nupdated: ${row.updated_at}\n---\nstatus: DONE`,
      );
      expect(row.updated_at).not.toBe(row.created_at);
    });

    it("accepts a serialized observation as the update match", async () => {
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: ["status: TODO"] },
      ]);
      const [serialized] = (await manager.openNodes(["Alice"], { observationTimestamps: true }))
        .entities[0].observations;

      const results = await manager.updateObservations([
        { entityName: "Alice", match: serialized, replacement: "status: DONE" },
      ]);

      expect(results).toEqual([{ entityName: "Alice", updatedObservations: ["status: DONE"] }]);
      expect((await manager.readGraph()).entities[0].observations).toEqual(["status: DONE"]);
    });

    it("accepts a serialized observation as the delete match and reports the stored content", async () => {
      await manager.createEntities([
        {
          name: "Alice",
          entityType: "person",
          observations: ["works at Acme Corp", "likes coffee"],
        },
      ]);
      const [serialized] = (await manager.openNodes(["Alice"], { observationTimestamps: true }))
        .entities[0].observations;

      const results = await manager.deleteObservations([
        { entityName: "Alice", observations: [serialized] },
      ]);

      expect(results).toEqual([
        { entityName: "Alice", deletedObservations: ["works at Acme Corp"] },
      ]);
      expect((await manager.readGraph()).entities[0].observations).toEqual(["likes coffee"]);
    });

    it("round-trips a multi-line observation whose body contains header-like lines", async () => {
      // Only the block serializeObservation wrote is stripped, so a body that
      // repeats `---` and `created:` stays part of the content.
      const content = "runs the build\n---\ncreated: not a header";
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: [content] },
      ]);
      const [serialized] = (await manager.openNodes(["Alice"], { observationTimestamps: true }))
        .entities[0].observations;

      expect(serialized.endsWith(`\n---\n${content}`)).toBe(true);
      await manager.updateObservations([
        { entityName: "Alice", match: serialized, replacement: "rewritten" },
      ]);
      expect((await manager.readGraph()).entities[0].observations).toEqual(["rewritten"]);
    });

    it("still addresses a row whose stored content begins with a block", async () => {
      // Rows written before the verbs dropped a leading block keep one in
      // their content, so the as-given candidate is tried before the stripped
      // one and such a row stays deletable.
      const block =
        "---\ncreated: 2026-01-01T00:00:00.000Z\nupdated: 2026-01-01T00:00:00.000Z\n---\npasted verbatim";
      await manager.createEntities([{ name: "Alice", entityType: "person", observations: [] }]);
      const db = new DatabaseSync(testFilePath);
      db.prepare(
        "INSERT INTO observations (entityName, content, created_at, updated_at) VALUES (?, ?, ?, ?)",
      ).run("Alice", block, "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z");
      db.close();

      const results = await manager.deleteObservations([
        { entityName: "Alice", observations: [block] },
      ]);

      expect(results).toEqual([{ entityName: "Alice", deletedObservations: [block] }]);
      expect((await manager.readGraph()).entities[0].observations).toEqual([]);
    });

    it("drops a leading block on create, adding the body only", async () => {
      const serialized =
        "---\ncreated: 2026-01-01T00:00:00.000Z\nupdated: 2026-01-01T00:00:00.000Z\n---\nPrefers morning meetings";

      const created = await manager.createEntities([
        { name: "Alice", entityType: "person", observations: [serialized] },
      ]);

      expect(created[0].observations).toEqual(["Prefers morning meetings"]);
      expect((await manager.readGraph()).entities[0].observations).toEqual([
        "Prefers morning meetings",
      ]);
    });

    it("drops a leading block on add, storing the body", async () => {
      await manager.createEntities([{ name: "Alice", entityType: "person", observations: [] }]);
      const serialized =
        "---\ncreated: 2026-01-01T00:00:00.000Z\nupdated: 2026-01-01T00:00:00.000Z\n---\nlikes coffee";

      const results = await manager.addObservations([
        { entityName: "Alice", contents: [serialized] },
      ]);

      expect(results).toEqual([{ entityName: "Alice", addedObservations: ["likes coffee"] }]);
      expect((await manager.readGraph()).entities[0].observations).toEqual(["likes coffee"]);
    });

    it("drops a leading block on an update replacement, storing the body", async () => {
      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: ["status: TODO"] },
      ]);
      const replacement =
        "---\ncreated: 2026-01-01T00:00:00.000Z\nupdated: 2026-01-01T00:00:00.000Z\n---\nstatus: DONE";

      const results = await manager.updateObservations([
        { entityName: "Alice", match: "status: TODO", replacement },
      ]);

      expect(results).toEqual([{ entityName: "Alice", updatedObservations: ["status: DONE"] }]);
      expect((await manager.readGraph()).entities[0].observations).toEqual(["status: DONE"]);
    });

    it("keeps a block that is not the one a read writes", async () => {
      // Only our own two keys describe managed metadata; any other frontmatter
      // is the caller's content and is stored as given.
      const content = "---\ntitle: meeting notes\n---\nPrefers morning meetings";

      await manager.createEntities([
        { name: "Alice", entityType: "person", observations: [content] },
      ]);

      expect((await manager.readGraph()).entities[0].observations).toEqual([content]);
    });
  });

  describe("data integrity", () => {
    it("rejects relations with a non-existent endpoint", async () => {
      await manager.createEntities([{ name: "Alice", entityType: "person", observations: [] }]);

      await expect(
        manager.createRelations([{ from: "Alice", to: "Ghost", relationType: "knows" }]),
      ).rejects.toThrow("Entity with name Ghost not found");
      await expect(
        manager.createRelations([{ from: "Ghost", to: "Alice", relationType: "knows" }]),
      ).rejects.toThrow("Entity with name Ghost not found");

      // The rejected batch is atomic: nothing was written.
      const graph = await manager.readGraph();
      expect(graph.relations).toHaveLength(0);
    });

    it("treats entity names case-insensitively", async () => {
      await manager.createEntities([{ name: "Alice", entityType: "person", observations: [] }]);

      // A case-variant create is deduplicated against the stored entity.
      const dup = await manager.createEntities([
        { name: "alice", entityType: "person", observations: [] },
      ]);
      expect(dup).toHaveLength(0);

      // open_nodes resolves different casing to the canonical name.
      const opened = await manager.openNodes(["ALICE"]);
      expect(opened.entities.map((e) => e.name)).toEqual(["Alice"]);

      // add_observations resolves case-insensitively and reports the canonical name.
      const added = await manager.addObservations([
        { entityName: "alice", contents: ["likes coffee"] },
      ]);
      expect(added[0].entityName).toBe("Alice");
      const graph = await manager.readGraph();
      expect(graph.entities.find((e) => e.name === "Alice")?.observations).toContain(
        "likes coffee",
      );
    });

    it("materializes and removes inverse relations", async () => {
      await manager.createEntities([
        { name: "A", entityType: "thing", observations: [] },
        { name: "B", entityType: "thing", observations: [] },
      ]);

      await manager.createRelations([{ from: "A", to: "B", relationType: "part_of" }]);
      let graph = await manager.readGraph();
      expect(graph.relations).toContainEqual({ from: "A", to: "B", relationType: "part_of" });
      expect(graph.relations).toContainEqual({ from: "B", to: "A", relationType: "contains" });

      // Deleting one side of the inverse pair removes both.
      await manager.deleteRelations([{ from: "A", to: "B", relationType: "part_of" }]);
      graph = await manager.readGraph();
      expect(graph.relations).toHaveLength(0);
    });
  });

  describe("legacy JSONL migration", () => {
    it("imports entities and relations from an existing JSONL file into a new database", async () => {
      const base = path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        `test-legacy-${Date.now()}`,
      );
      const jsonlPath = `${base}.jsonl`;
      const dbPath = `${base}.db`;

      await fs.writeFile(
        jsonlPath,
        [
          JSON.stringify({
            type: "entity",
            name: "Alice",
            entityType: "person",
            observations: ["works at Acme Corp"],
          }),
          JSON.stringify({
            type: "entity",
            name: "Acme Corp",
            entityType: "company",
            observations: [],
          }),
          JSON.stringify({
            type: "relation",
            from: "Alice",
            to: "Acme Corp",
            relationType: "works_at",
          }),
        ].join("\n"),
      );

      const migrationManager = await KnowledgeGraphManager.open(dbPath);
      const graph = await migrationManager.readGraph();

      expect(graph.entities).toHaveLength(2);
      expect(graph.entities[0].name).toBe("Alice");
      expect(graph.entities[0].observations).toEqual(["works at Acme Corp"]);
      expect(graph.relations).toHaveLength(1);
      expect(graph.relations[0]).toEqual({
        from: "Alice",
        to: "Acme Corp",
        relationType: "works_at",
      });

      // Legacy file is left in place as a backup
      expect(await fs.readFile(jsonlPath, "utf-8")).toContain('"type":"entity"');

      migrationManager.close();
      await fs.unlink(dbPath);
      await fs.unlink(jsonlPath);
    });

    it("imports relations that precede their entities in the file", async () => {
      const base = path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        `test-legacy-out-of-order-${Date.now()}`,
      );
      const jsonlPath = `${base}.jsonl`;
      const dbPath = `${base}.db`;

      // Legacy JSONL had no foreign keys, so upstream files can legally place
      // a relation line before the entity lines it references. The two-pass
      // import must accept that ordering.
      await fs.writeFile(
        jsonlPath,
        [
          JSON.stringify({
            type: "relation",
            from: "Alice",
            to: "Acme Corp",
            relationType: "works_at",
          }),
          JSON.stringify({
            type: "entity",
            name: "Alice",
            entityType: "person",
            observations: [],
          }),
          JSON.stringify({
            type: "entity",
            name: "Acme Corp",
            entityType: "company",
            observations: [],
          }),
        ].join("\n"),
      );

      const migrationManager = await KnowledgeGraphManager.open(dbPath);
      const graph = await migrationManager.readGraph();

      expect(graph.entities).toHaveLength(2);
      expect(graph.relations).toEqual([
        { from: "Alice", to: "Acme Corp", relationType: "works_at" },
      ]);

      migrationManager.close();
      await fs.unlink(dbPath);
      await fs.unlink(jsonlPath);
    });

    it("canonicalizes case-variant endpoints and drops dangling relations", async () => {
      const base = path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        `test-legacy-dangling-${Date.now()}`,
      );
      const jsonlPath = `${base}.jsonl`;
      const dbPath = `${base}.db`;

      await fs.writeFile(
        jsonlPath,
        [
          JSON.stringify({
            type: "entity",
            name: "Alice",
            entityType: "person",
            observations: [],
          }),
          JSON.stringify({
            type: "entity",
            name: "Acme Corp",
            entityType: "company",
            observations: [],
          }),
          // Case-variant endpoints canonicalized to stored casing.
          JSON.stringify({
            type: "relation",
            from: "alice",
            to: "acme corp",
            relationType: "works_at",
          }),
          // Dangling edge: 'Ghost' never appears as an entity.
          JSON.stringify({
            type: "relation",
            from: "Ghost",
            to: "Alice",
            relationType: "knows",
          }),
        ].join("\n"),
      );

      const migrationManager = await KnowledgeGraphManager.open(dbPath);
      const graph = await migrationManager.readGraph();

      expect(graph.entities).toHaveLength(2);
      // The case-variant relation is canonicalized to stored casing; the
      // dangling 'Ghost' edge is dropped, mirroring migration 005's rebuild.
      expect(graph.relations).toEqual([
        { from: "Alice", to: "Acme Corp", relationType: "works_at" },
      ]);

      migrationManager.close();
      await fs.unlink(dbPath);
      await fs.unlink(jsonlPath);
    });

    it("migrates legacy memory.json files", async () => {
      const base = path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        `test-legacy-json-${Date.now()}`,
      );
      const jsonPath = `${base}.json`;
      const dbPath = `${base}.db`;

      await fs.writeFile(
        jsonPath,
        [
          JSON.stringify({ type: "entity", name: "Bob", entityType: "person", observations: [] }),
        ].join("\n"),
      );

      const migrationManager = await KnowledgeGraphManager.open(dbPath);
      const graph = await migrationManager.readGraph();
      expect(graph.entities).toHaveLength(1);
      expect(graph.entities[0].name).toBe("Bob");

      migrationManager.close();
      await fs.unlink(dbPath);
      await fs.unlink(jsonPath);
    });

    it("does not re-import when the database already exists", async () => {
      const base = path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        `test-legacy-existing-${Date.now()}`,
      );
      const jsonlPath = `${base}.jsonl`;
      const dbPath = `${base}.db`;

      // Pre-populate the database
      const preManager = await KnowledgeGraphManager.open(dbPath);
      await preManager.createEntities([
        { name: "Existing", entityType: "person", observations: ["from db"] },
      ]);
      preManager.close();

      // Legacy file with different content
      await fs.writeFile(
        jsonlPath,
        [
          JSON.stringify({
            type: "entity",
            name: "Legacy",
            entityType: "person",
            observations: [],
          }),
        ].join("\n"),
      );

      // Reopen: migration must not run because the database already exists
      const reopenManager = await KnowledgeGraphManager.open(dbPath);
      const graph = await reopenManager.readGraph();
      expect(graph.entities).toHaveLength(1);
      expect(graph.entities[0].name).toBe("Existing");

      reopenManager.close();
      await fs.unlink(dbPath);
      await fs.unlink(jsonlPath);
    });

    it("ignores an empty legacy JSONL file", async () => {
      const base = path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        `test-legacy-empty-${Date.now()}`,
      );
      const jsonlPath = `${base}.jsonl`;
      const dbPath = `${base}.db`;

      await fs.writeFile(jsonlPath, "\n\n");

      const migrationManager = await KnowledgeGraphManager.open(dbPath);
      const graph = await migrationManager.readGraph();
      expect(graph.entities).toHaveLength(0);

      migrationManager.close();
      await fs.unlink(dbPath);
      await fs.unlink(jsonlPath);
    });

    it("does not delete an inverse edge when the requested relation never matched", async () => {
      const base = path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        `test-legacy-inverse-${Date.now()}`,
      );
      const jsonlPath = `${base}.jsonl`;
      const dbPath = `${base}.db`;

      // Legacy JSONL has no inverse materialization, so this file can hold
      // Parent -contains-> Child without its declared opposite. Deleting the
      // opposite by name must not take this edge with it.
      await fs.writeFile(
        jsonlPath,
        [
          JSON.stringify({ type: "entity", name: "Child", entityType: "thing", observations: [] }),
          JSON.stringify({ type: "entity", name: "Parent", entityType: "thing", observations: [] }),
          JSON.stringify({
            type: "relation",
            from: "Parent",
            to: "Child",
            relationType: "contains",
          }),
        ].join("\n"),
      );

      const migrationManager = await KnowledgeGraphManager.open(dbPath);
      const deleted = await migrationManager.deleteRelations([
        { from: "Child", to: "Parent", relationType: "part_of" },
      ]);

      // Nothing matched, so nothing is removed and nothing is reported.
      expect(deleted).toEqual([]);
      expect((await migrationManager.readGraph()).relations).toEqual([
        { from: "Parent", to: "Child", relationType: "contains" },
      ]);

      migrationManager.close();
      await fs.unlink(dbPath);
      await fs.unlink(jsonlPath);
    });
  });
});
