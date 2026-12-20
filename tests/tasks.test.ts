import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app, auth, createList, registerUser, resetDb, type TestUser } from "./helpers.js";

describe("tasks", () => {
  let alice: TestUser;
  let bob: TestUser;
  let listId: string;

  beforeEach(async () => {
    await resetDb();
    alice = await registerUser({ email: "alice@example.com", name: "Alice" });
    bob = await registerUser({ email: "bob@example.com", name: "Bob" });
    const list = await createList(alice, "Tasks list");
    listId = list.id;
  });

  async function shareWithBob() {
    await request(app)
      .post(`/api/lists/${listId}/invitations`)
      .set(auth(alice))
      .send({ email: bob.email })
      .expect(201);
    const pending = await request(app).get("/api/invitations").set(auth(bob)).expect(200);
    await request(app)
      .post(`/api/invitations/${pending.body[0].id}/accept`)
      .set(auth(bob))
      .expect(200);
  }

  it("creates new tasks at the top and shifts existing positions", async () => {
    const first = await request(app)
      .post(`/api/lists/${listId}/tasks`)
      .set(auth(alice))
      .send({ title: "First" })
      .expect(201);
    expect(first.body.position).toBe(0);
    expect(first.body.status).toBe("TODO");

    const second = await request(app)
      .post(`/api/lists/${listId}/tasks`)
      .set(auth(alice))
      .send({ title: "Second" })
      .expect(201);
    expect(second.body.position).toBe(0);

    const list = await request(app)
      .get(`/api/lists/${listId}/tasks`)
      .set(auth(alice))
      .expect(200);
    expect(list.body.map((t: { title: string }) => t.title)).toEqual(["Second", "First"]);
    expect(list.body.map((t: { position: number }) => t.position)).toEqual([0, 1]);
  });

  it("creates tasks with status DONE at the bottom", async () => {
    await request(app)
      .post(`/api/lists/${listId}/tasks`)
      .set(auth(alice))
      .send({ title: "Active" })
      .expect(201);
    const done = await request(app)
      .post(`/api/lists/${listId}/tasks`)
      .set(auth(alice))
      .send({ title: "Finished", status: "DONE" })
      .expect(201);

    const list = await request(app)
      .get(`/api/lists/${listId}/tasks`)
      .set(auth(alice))
      .expect(200);
    expect(list.body.map((t: { title: string }) => t.title)).toEqual(["Active", "Finished"]);
    expect(done.body.position).toBe(1);
  });

  it("moves a task to the bottom when marked done and back to the top when unchecked", async () => {
    for (const title of ["One", "Two", "Three"]) {
      await request(app)
        .post(`/api/lists/${listId}/tasks`)
        .set(auth(alice))
        .send({ title })
        .expect(201);
    }
    const initial = await request(app)
      .get(`/api/lists/${listId}/tasks`)
      .set(auth(alice))
      .expect(200);
    expect(initial.body.map((t: { title: string }) => t.title)).toEqual([
      "Three",
      "Two",
      "One",
    ]);
    const three = initial.body.find((t: { title: string }) => t.title === "Three");

    const checked = await request(app)
      .patch(`/api/tasks/${three.id}`)
      .set(auth(alice))
      .send({ status: "DONE" })
      .expect(200);
    expect(checked.body.status).toBe("DONE");
    expect(checked.body.position).toBe(2);

    const afterCheck = await request(app)
      .get(`/api/lists/${listId}/tasks`)
      .set(auth(alice))
      .expect(200);
    expect(afterCheck.body.map((t: { title: string }) => t.title)).toEqual([
      "Two",
      "One",
      "Three",
    ]);
    expect(afterCheck.body.map((t: { position: number }) => t.position)).toEqual([0, 1, 2]);

    const unchecked = await request(app)
      .patch(`/api/tasks/${three.id}`)
      .set(auth(alice))
      .send({ status: "TODO" })
      .expect(200);
    expect(unchecked.body.position).toBe(0);

    const afterUncheck = await request(app)
      .get(`/api/lists/${listId}/tasks`)
      .set(auth(alice))
      .expect(200);
    expect(afterUncheck.body.map((t: { title: string }) => t.title)).toEqual([
      "Three",
      "Two",
      "One",
    ]);
    expect(afterUncheck.body.map((t: { position: number }) => t.position)).toEqual([0, 1, 2]);
  });

  it("keeps task order for status changes that do not involve DONE", async () => {
    for (const title of ["One", "Two"]) {
      await request(app)
        .post(`/api/lists/${listId}/tasks`)
        .set(auth(alice))
        .send({ title })
        .expect(201);
    }
    const initial = await request(app)
      .get(`/api/lists/${listId}/tasks`)
      .set(auth(alice))
      .expect(200);
    const two = initial.body.find((t: { title: string }) => t.title === "Two");

    await request(app)
      .patch(`/api/tasks/${two.id}`)
      .set(auth(alice))
      .send({ status: "IN_PROGRESS" })
      .expect(200);
    await request(app)
      .patch(`/api/tasks/${two.id}`)
      .set(auth(alice))
      .send({ status: "TODO" })
      .expect(200);

    const final = await request(app)
      .get(`/api/lists/${listId}/tasks`)
      .set(auth(alice))
      .expect(200);
    expect(final.body.map((t: { title: string }) => t.title)).toEqual(["Two", "One"]);
    expect(final.body.map((t: { position: number }) => t.position)).toEqual([0, 1]);
  });

  it("rejects an empty title", async () => {
    await request(app)
      .post(`/api/lists/${listId}/tasks`)
      .set(auth(alice))
      .send({ title: "   " })
      .expect(400);
  });

  it("non-members cannot create or read tasks", async () => {
    await request(app)
      .post(`/api/lists/${listId}/tasks`)
      .set(auth(bob))
      .send({ title: "Nope" })
      .expect(403);

    await request(app).get(`/api/lists/${listId}/tasks`).set(auth(bob)).expect(403);
  });

  it("an accepted collaborator can create, read, update and delete tasks", async () => {
    await shareWithBob();

    const created = await request(app)
      .post(`/api/lists/${listId}/tasks`)
      .set(auth(bob))
      .send({ title: "Written by Bob", description: "hello" })
      .expect(201);

    const list = await request(app).get(`/api/lists/${listId}`).set(auth(alice)).expect(200);
    expect(list.body.tasks).toHaveLength(1);

    const updated = await request(app)
      .patch(`/api/tasks/${created.body.id}`)
      .set(auth(alice))
      .send({ status: "DONE" })
      .expect(200);
    expect(updated.body.status).toBe("DONE");
    expect(updated.body.title).toBe("Written by Bob");

    await request(app)
      .delete(`/api/tasks/${created.body.id}`)
      .set(auth(bob))
      .expect(204);
  });

  it("non-members cannot modify tasks on someone else's list", async () => {
    const created = await request(app)
      .post(`/api/lists/${listId}/tasks`)
      .set(auth(alice))
      .send({ title: "Private" })
      .expect(201);

    await request(app)
      .patch(`/api/tasks/${created.body.id}`)
      .set(auth(bob))
      .send({ title: "Hijacked" })
      .expect(403);

    await request(app).delete(`/api/tasks/${created.body.id}`).set(auth(bob)).expect(403);
  });

  it("assignee must be a member of the list", async () => {
    const res = await request(app)
      .post(`/api/lists/${listId}/tasks`)
      .set(auth(alice))
      .send({ title: "Assigned", assigneeId: bob.id })
      .expect(400);
    expect(res.body.error.message).toMatch(/member/i);

    await shareWithBob();
    const ok = await request(app)
      .post(`/api/lists/${listId}/tasks`)
      .set(auth(alice))
      .send({ title: "Assigned", assigneeId: bob.id })
      .expect(201);
    expect(ok.body.assignee.id).toBe(bob.id);
  });

  it("clears dueDate and assignee with null", async () => {
    await shareWithBob();
    const created = await request(app)
      .post(`/api/lists/${listId}/tasks`)
      .set(auth(alice))
      .send({
        title: "With extras",
        dueDate: new Date().toISOString(),
        assigneeId: bob.id,
        status: "IN_PROGRESS",
      })
      .expect(201);
    expect(created.body.dueDate).not.toBeNull();

    const cleared = await request(app)
      .patch(`/api/tasks/${created.body.id}`)
      .set(auth(bob))
      .send({ dueDate: null, assigneeId: null })
      .expect(200);
    expect(cleared.body.dueDate).toBeNull();
    expect(cleared.body.assignee).toBeNull();
  });

  it("rejects an update with no fields", async () => {
    const created = await request(app)
      .post(`/api/lists/${listId}/tasks`)
      .set(auth(alice))
      .send({ title: "Task" })
      .expect(201);

    await request(app)
      .patch(`/api/tasks/${created.body.id}`)
      .set(auth(alice))
      .send({})
      .expect(400);
  });

  it("returns 404 for a nonexistent task", async () => {
    await request(app).patch("/api/tasks/nope").set(auth(alice)).send({ title: "x" }).expect(404);
    await request(app).delete("/api/tasks/nope").set(auth(alice)).expect(404);
  });
});
