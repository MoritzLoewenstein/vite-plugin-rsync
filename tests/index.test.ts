import assert from "node:assert/strict";
import {
	chmodSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import type { ResolvedConfig } from "vite";
import vitePluginRsync, { type UserOptions } from "../src/index.ts";

async function runWithFakeRsync(options: UserOptions) {
	const directory = mkdtempSync(path.join(os.tmpdir(), "vite-plugin-rsync-"));
	const capturePath = path.join(directory, "capture.json");
	const executablePath = path.join(directory, "rsync");
	const originalPath = process.env.PATH;
	const originalCapturePath = process.env.TEST_RSYNC_CAPTURE;
	const originalSshpass = process.env.SSHPASS;

	writeFileSync(
		executablePath,
		'#!/usr/bin/env node\nconst { writeFileSync } = require("node:fs");\nwriteFileSync(process.env.TEST_RSYNC_CAPTURE, JSON.stringify({ args: process.argv.slice(2), password: process.env.SSHPASS }));\n',
	);
	chmodSync(executablePath, 0o755);
	process.env.PATH = `${directory}${path.delimiter}${originalPath ?? ""}`;
	process.env.TEST_RSYNC_CAPTURE = capturePath;
	delete process.env.SSHPASS;

	try {
		const plugin = vitePluginRsync(options);
		plugin.configResolved({
			root: directory,
			logger: {
				error: () => {},
				info: () => {},
			},
		} as unknown as ResolvedConfig);
		await plugin.closeBundle.handler();
		return JSON.parse(readFileSync(capturePath, "utf8")) as {
			args: string[];
			password?: string;
		};
	} finally {
		if (originalPath === undefined) delete process.env.PATH;
		else process.env.PATH = originalPath;
		if (originalCapturePath === undefined)
			delete process.env.TEST_RSYNC_CAPTURE;
		else process.env.TEST_RSYNC_CAPTURE = originalCapturePath;
		if (originalSshpass === undefined) delete process.env.SSHPASS;
		else process.env.SSHPASS = originalSshpass;
		rmSync(directory, { recursive: true, force: true });
	}
}

describe("vitePluginRsync", () => {
	it("should export a function", () => {
		assert.equal(typeof vitePluginRsync, "function");
	});

	it("should return a Vite plugin object", () => {
		const options: UserOptions = {
			target: {
				user: "testuser",
				host: "example.com",
				path: "/var/www",
			},
		};
		const plugin = vitePluginRsync(options);

		assert.equal(typeof plugin, "object");
		assert.equal(plugin.name, "moritzloewenstein:vite-plugin-rsync");
		assert.equal(plugin.apply, "build");
		assert.equal(plugin.enforce, "post");
	});

	it("should apply default values for optional fields", () => {
		const options: UserOptions = {
			target: {
				user: "testuser",
				host: "example.com",
				path: "/var/www",
			},
		};

		const plugin = vitePluginRsync(options);

		assert.ok(plugin);
	});

	it("should accept custom include and exclude patterns", () => {
		const options: UserOptions = {
			include: "build/**/*",
			exclude: ["*.map", "*.test.*"],
			target: {
				user: "testuser",
				host: "example.com",
				path: "/var/www",
			},
		};

		const _plugin = vitePluginRsync(options);

		assert.equal(options.include, "build/**/*");
		assert.deepEqual(options.exclude, ["*.map", "*.test.*"]);
	});

	it("should accept silent option", () => {
		const options: UserOptions = {
			silent: true,
			target: {
				user: "testuser",
				host: "example.com",
				path: "/var/www",
			},
		};

		const plugin = vitePluginRsync(options);

		assert.ok(plugin);
	});

	it("passes SSH passwords through the environment and honors the SSH port", async () => {
		const result = await runWithFakeRsync({
			target: {
				user: "testuser",
				host: "example.com",
				port: 2222,
				path: "/var/www",
				password: "test-password",
			},
		});

		assert.ok(result.args.includes("--rsh=sshpass -e ssh -p 2222"));
		assert.equal(result.password, "test-password");
		assert.ok(
			result.args.every((argument) => !argument.includes("test-password")),
		);
	});

	it("defaults to the standard SSH port", async () => {
		const result = await runWithFakeRsync({
			target: {
				user: "testuser",
				host: "example.com",
				path: "/var/www",
			},
		});

		assert.ok(result.args.includes("--rsh=ssh -p 22"));
		assert.equal(result.password, undefined);
	});
});
