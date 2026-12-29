"""python3 scripts/heavy_test.py: who starts, and that nothing is left behind. The jobs are real and tiny, on a queue of their own."""
import importlib.machinery, importlib.util, os, signal, subprocess, sys, tempfile, time, unittest

HEAVY = os.path.join(os.path.dirname(os.path.abspath(__file__)), "heavy")
sys.dont_write_bytecode = True
loader = importlib.machinery.SourceFileLoader("heavy", HEAVY)
heavy = importlib.util.module_from_spec(importlib.util.spec_from_loader("heavy", loader))
loader.exec_module(heavy)
GB = heavy.GB


def job(id, mem=1, cpu=4, kind="work", started=None, asked=1000, turn=False, used=0, max=600):
    return dict(id=id, mem=mem * GB, cpu=cpu, kind=kind, started=started, asked=asked, turn=turn, used=int(used * GB), max=max)


class Plan(unittest.TestCase):
    def starts(self, jobs, free, older=False, now=1000):
        return heavy.plan(jobs, free * GB, older, now)[0]

    def test_what_fits_starts_and_three_stay_free(self):
        self.assertEqual(self.starts([job(1), job(2)], 5), [1, 2])
        self.assertEqual(self.starts([job(1), job(2)], 4), [1])

    def test_what_was_promised_and_is_not_used_yet_is_not_free(self):
        self.assertEqual(self.starts([job(1, 3, started=1), job(2, 2)], 7), [])
        self.assertEqual(self.starts([job(1, 3, started=1, used=2), job(2, 2)], 7), [2])

    def test_the_small_go_past_the_big_until_it_has_waited(self):
        jobs = [job(1, 3, started=1, used=3), job(2, 4), job(3, 1)]
        self.assertEqual(self.starts(jobs, 5), [3])
        self.assertEqual(self.starts(jobs, 5, now=1000 + heavy.PATIENCE + 1), [])

    def test_past_one_that_has_waited_goes_only_what_ends_before_it_could_start(self):
        # The first ends by 1900 at the latest, and only then is there room for the second.
        now = 1000 + heavy.PATIENCE + 1
        jobs = [job(1, 3, started=700, used=3, max=1200), job(2, 4), job(3, 1, max=300), job(4, 1, max=900)]
        self.assertEqual(self.starts(jobs, 6, now=now), [3])
        self.assertEqual(self.starts(jobs, 6, now=1000 + 3 * heavy.PATIENCE + 1), [])

    def test_one_that_waits_for_others_memory_holds_nobody_back(self):
        self.assertEqual(self.starts([job(1, 9), job(2, 1)], 5, now=9999), [2])

    def test_two_e2e_and_one_at_most_without_its_turn(self):
        e2e = lambda id, **has: job(id, kind="e2e", **has)
        self.assertEqual(self.starts([e2e(1), e2e(2)], 12), [1])
        self.assertEqual(self.starts([e2e(1), e2e(2, turn=True), e2e(3)], 12), [2, 1])
        self.assertEqual(self.starts([e2e(1, started=1), e2e(2, turn=True), e2e(3)], 12), [2])
        self.assertEqual(self.starts([e2e(1, started=1), e2e(2), job(3)], 12), [3])
        self.assertEqual(self.starts([e2e(1, started=1, turn=True), e2e(2)], 12), [2])

    def test_what_the_older_queue_runs_is_one_of_the_two(self):
        e2e = lambda id, **has: job(id, kind="e2e", **has)
        self.assertEqual(self.starts([e2e(1), e2e(2)], 12, older=True), [1])
        self.assertEqual(self.starts([e2e(1, started=1), e2e(2)], 12, older=True), [])

    def test_alone_waits_for_its_turn_and_for_every_e2e(self):
        self.assertEqual(self.starts([job(1, kind="alone")], 12), [])
        self.assertEqual(self.starts([job(1, kind="alone", turn=True), job(2, kind="e2e", started=1)], 12), [])
        self.assertEqual(self.starts([job(1, kind="alone", started=1, turn=True), job(2, kind="e2e")], 12), [])

    def test_an_e2e_is_what_runs_them_not_what_names_one(self):
        runs = ["npm run e2e", "npm run e2e -- notices.test", "npm run -s e2e", "node scripts/e2e.mjs smoke", "/usr/bin/node /a/scripts/e2e.mjs",
                "node --test e2e/notices.test.ts", "node --test --test-concurrency=1 /a/e2e/x.test.ts", "bash -c npx tsc && npm run e2e; echo done"]
        names = ["npx eslint src/features/notices e2e/notices.test.ts", "npx tsc -p e2e/tsconfig.json", "npx eslint scripts/e2e.mjs", "npm run e2e-leaks",
                 "node --test /a/crew-e2e-b/x.test.mjs", "node --test src/a.test.ts; npx eslint e2e/a.test.ts", "npx vitest run scripts/e2e-leaks.test.mjs", "cargo test e2e"]
        self.assertEqual([line for line in runs if not heavy.E2E.search(line)], [])
        self.assertEqual([line for line in names if heavy.E2E.search(line)], [])

    def test_alone_waits_for_all_and_nobody_joins_it(self):
        self.assertEqual(self.starts([job(1, started=1), job(2, kind="alone", turn=True), job(3)], 12), [])
        self.assertEqual(self.starts([job(2, kind="alone", turn=True), job(3)], 12), [2])
        self.assertEqual(self.starts([job(2, kind="alone", started=1), job(3)], 12), [])

    def test_the_threads_run_out(self):
        self.assertEqual(self.starts([job(n) for n in range(1, 7)], 15), [1, 2, 3, 4])
        self.assertEqual(self.starts([job(n) for n in range(1, 7)], 15, older=True), [1, 2])


@unittest.skipUnless(sys.platform == "linux" and os.environ.get("XDG_RUNTIME_DIR") and not os.environ.get("CREW_HEAVY"), "needs systemd of its own")
class Live(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.at = self.dir.name
        self.env = {**os.environ, "CREW_HEAVY_DIR": f"{self.at}/state", "CREW_HEAVY_OLD_LOCK": f"{self.at}/old", "CREW_HEAVY_MEMINFO": f"{self.at}/meminfo"}
        self.free(9)
        self.began = []

    def tearDown(self):
        for each in self.began:
            if each.poll() is None:
                each.kill()
            each.communicate()
        self.dir.cleanup()

    def free(self, gigas):
        with open(f"{self.at}/meminfo", "w") as file:
            file.write(f"MemTotal: {16 << 20} kB\nMemAvailable: {gigas << 20} kB\n")

    def start(self, *args, **env):
        self.began.append(subprocess.Popen([HEAVY, *args], env={**self.env, **env}, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True))
        return self.began[-1]

    def run_(self, *args, **env):
        done = self.start(*args, **env)
        return done.communicate(timeout=30)[0], done.returncode

    def eventually(self, holds, within=12):
        until = time.time() + within
        while not holds():
            self.assertLess(time.time(), until)
            time.sleep(0.05)

    def lives(self, word):
        return subprocess.run(["pgrep", "-f", f"^sleep {word}$"], capture_output=True).returncode == 0

    def test_it_says_what_the_command_did(self):
        said, code = self.run_("--mem", "100M", "--", "sh", "-c", "echo $TMPDIR; exit 3")
        self.assertEqual(code, 3)
        self.assertFalse(os.path.exists(said.split("\n")[0]))
        self.assertTrue(said.startswith("/var/tmp/crew-heavy-"))

    def test_over_its_memory_it_ends(self):
        said, code = self.run_("--mem", "60M", "--", sys.executable, "-c", "b = [bytearray(20 << 20) for _ in range(20)]")
        self.assertEqual(code, 137, said)
        self.assertIn("went over its memory", said)

    def test_what_it_leaves_behind_ends_with_it(self):
        for args, word, code in ((["60s"], "71.1", 0), (["1s"], "71.2", 124)):
            said, got = self.run_("--mem", "100M", "--max", *args, "--", "sh", "-c", f"setsid sleep {word} & sleep {0.2 if code == 0 else 60}")
            self.assertEqual(got, code, said)
            self.assertFalse(self.lives(word))

    def test_killed_outright_it_leaves_nothing(self):
        for which, word in ((signal.SIGKILL, "72.1"), (signal.SIGTERM, "72.2")):
            one = self.start("--mem", "100M", "--", "sh", "-c", f"setsid sleep {word} & wait")
            self.eventually(lambda: self.lives(word))
            one.send_signal(which)
            self.eventually(lambda: not self.lives(word))

    def test_it_waits_for_memory_and_for_nobody_dead(self):
        one = self.start("--mem", "5G", "--", "sleep", "73.1")
        self.eventually(lambda: self.lives("73.1"))
        two = self.start("--mem", "2G", "--", "sleep", "0")
        time.sleep(1.5)
        self.assertIsNone(two.poll())
        one.kill()
        self.assertEqual(two.wait(15), 0)

    def test_with_the_older_queue_there_are_never_three_e2e(self):
        def e2e(word):
            return self.start("--mem", "1G", "--e2e", "--", "sleep", word)

        def older(word):
            self.began.append(subprocess.Popen(["flock", "-o", f"{self.at}/old", "sleep", word], stdout=subprocess.PIPE))
            return self.began[-1]

        def end(word):
            subprocess.run(["pkill", "-f", f"^sleep {word}$"])

        self.addCleanup(subprocess.run, ["pkill", "-f", r"^sleep 74\.[1-5]$"])
        older("74.1")
        self.eventually(lambda: self.lives("74.1"))
        e2e("74.2")
        self.eventually(lambda: self.lives("74.2"))
        older("74.3")
        time.sleep(0.2)
        e2e("74.4")
        time.sleep(1.5)
        self.assertFalse(self.lives("74.4"))
        # 74.2 started without its turn. When that comes it leaves it to the next, and there are two again.
        end("74.1")
        self.eventually(lambda: self.lives("74.3"))
        time.sleep(1.5)
        self.assertFalse(self.lives("74.4"))
        end("74.3")
        self.eventually(lambda: self.lives("74.4"))
        self.assertTrue(self.lives("74.2"))
        older("74.5")
        time.sleep(1)
        self.assertFalse(self.lives("74.5"))
        end("74.2")
        end("74.4")
        self.eventually(lambda: self.lives("74.5"))
        end("74.5")

    def test_only_its_own_is_stopped(self):
        one = self.start("--mem", "100M", "--", "sleep", "75.1", CREW_TOKEN="a")
        self.eventually(lambda: self.lives("75.1"))
        self.assertIn("yours", self.run_("status", CREW_TOKEN="a")[0])
        self.assertNotEqual(self.run_("stop", "1", CREW_TOKEN="b")[1], 0)
        self.assertIsNone(one.poll())
        self.assertEqual(self.run_("stop", "1", CREW_TOKEN="a")[1], 0)
        self.assertEqual(one.wait(15), 143)
        self.assertFalse(self.lives("75.1"))


if __name__ == "__main__":
    unittest.main()
