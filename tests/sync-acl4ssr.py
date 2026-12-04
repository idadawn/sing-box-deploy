#!/usr/bin/env python3
"""ACL4SSR snapshot sync contracts; canned upstream responses, no network access."""
import contextlib
import importlib.util
import io
import json
import os
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('sync_acl4ssr', ROOT / 'scripts/sync-acl4ssr.py')
sync_acl4ssr = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync_acl4ssr)

FIRST, SECOND, THIRD = 'a' * 40, 'b' * 40, 'c' * 40
REFERENCE = 'https://api.github.com/repos/' + sync_acl4ssr.REPOSITORY + '/git/ref/heads/' + sync_acl4ssr.BRANCH
ARCHIVE = 'https://codeload.github.com/' + sync_acl4ssr.REPOSITORY + '/tar.gz/'


def upstream_archive(sha, extra=None, missing=(), empty=(), others=()):
    """Build a tarball shaped like the GitHub archive of one commit."""
    files = {name: ('rule ' + sha[0] + '\n').encode()
             for name in sync_acl4ssr.REQUIRED_FILES if name not in missing}
    for name in empty:
        files[name] = b''
    files.update(extra or {})
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode='w:gz') as archive:
        for name, content in files.items():
            member = tarfile.TarInfo('ACL4SSR-' + sha + '/' + name)
            member.size = len(content)
            archive.addfile(member, io.BytesIO(content))
        for member in others:
            archive.addfile(member)
    return buffer.getvalue()


class FakeUpstream:
    """Serve the branch reference and commit archives from memory."""

    def __init__(self):
        self.head, self.archives, self.requests = None, {}, []

    def download(self, url):
        self.requests.append(url)
        if url == REFERENCE:
            body = json.dumps({'object': {'sha': self.head}}).encode()
        else:
            body = self.archives[url[len(ARCHIVE):]]
        return io.BytesIO(body)


class SyncTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.state = Path(temporary.name).resolve()
        self.upstream = FakeUpstream()
        patcher = patch.object(sync_acl4ssr, 'download', self.upstream.download)
        patcher.start()
        self.addCleanup(patcher.stop)

    def sync(self, head, archive=None):
        """Point the fake upstream at one commit, run a sync and return its output."""
        self.upstream.head = head
        if archive is not None:
            self.upstream.archives[head] = archive
        with contextlib.redirect_stdout(io.StringIO()) as output:
            sync_acl4ssr.sync(self.state)
        return output.getvalue()

    def entries(self):
        return sorted(path.name for path in self.state.iterdir())

    def layout(self):
        """Return where `current` points and which entries the state directory holds."""
        return os.readlink(self.state / 'current'), self.entries()

    def metadata(self):
        return json.loads((self.state / 'current' / 'metadata.json').read_text(encoding='utf-8'))

    def test_fresh_sync_stores_rules_under_the_commit_and_switches_current(self):
        link = tarfile.TarInfo('ACL4SSR-' + FIRST + '/Acl/link.acl')
        link.type, link.linkname = tarfile.SYMTYPE, 'banAD.acl'
        folder = tarfile.TarInfo('ACL4SSR-' + FIRST + '/Clash/unused')
        folder.type = tarfile.DIRTYPE
        archive = upstream_archive(FIRST, extra={'Clash/Rules/Local.list': b'local\n', 'README.md': b'# rules\n'},
                                   others=[link, folder])
        self.assertIn('snapshot is ready', self.sync(FIRST, archive))
        self.assertEqual(self.upstream.requests, [REFERENCE, ARCHIVE + FIRST])
        self.assertEqual(self.layout(), (FIRST, [FIRST, 'current']))
        snapshot = self.state / 'current'
        for name in sync_acl4ssr.REQUIRED_FILES:
            self.assertEqual((snapshot / name).read_bytes(), b'rule a\n', name)
        self.assertEqual((snapshot / 'Clash/Rules/Local.list').read_bytes(), b'local\n')
        self.assertEqual((snapshot / 'README.md').read_bytes(), b'# rules\n')
        self.assertFalse((snapshot / 'Acl/link.acl').exists())
        self.assertFalse((snapshot / 'Clash/unused').exists())
        metadata = self.metadata()
        self.assertEqual((metadata['repository'], metadata['branch'], metadata['commit']),
                         ('https://github.com/ACL4SSR/ACL4SSR', 'master', FIRST))
        self.assertRegex(metadata['synced_at'], r'^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+00:00$')

    def test_unchanged_commit_only_reads_the_reference(self):
        self.sync(FIRST, upstream_archive(FIRST))
        self.upstream.requests.clear()
        self.assertIn('already current', self.sync(FIRST))
        self.assertEqual(self.upstream.requests, [REFERENCE])
        self.assertEqual(self.layout(), (FIRST, [FIRST, 'current']))
        self.assertEqual(self.metadata()['commit'], FIRST)

    def test_new_commit_switches_current_and_keeps_only_the_previous_snapshot(self):
        self.sync(FIRST, upstream_archive(FIRST))
        self.sync(SECOND, upstream_archive(SECOND))
        self.assertEqual(self.upstream.requests[-1], ARCHIVE + SECOND)
        self.assertEqual(self.layout(), (SECOND, [FIRST, SECOND, 'current']))
        self.assertEqual((self.state / 'current' / 'Acl/banAD.acl').read_bytes(), b'rule b\n')
        self.sync(THIRD, upstream_archive(THIRD))
        self.assertEqual(self.layout(), (THIRD, [SECOND, THIRD, 'current']))

    def test_broken_archive_keeps_the_serving_snapshot(self):
        self.sync(FIRST, upstream_archive(FIRST))
        broken = {
            'wrong-root': upstream_archive('f' * 40),
            'path-escape': upstream_archive(SECOND, extra={'Acl/../../escape.acl': b'escape\n'}),
            'missing-rules': upstream_archive(SECOND, missing=('Clash/mrs/ProxyGFWlist_domain.mrs',)),
            'empty-rule': upstream_archive(SECOND, empty=('Acl/banAD.acl',)),
        }
        for label, archive in broken.items():
            with self.subTest(label=label):
                with self.assertRaises(ValueError):
                    self.sync(SECOND, archive)
                self.assertEqual(self.layout(), (FIRST, [FIRST, 'current']))
                self.assertEqual((self.state / 'current' / 'Acl/banAD.acl').read_bytes(), b'rule a\n')

    def test_invalid_commit_reference_stops_before_any_download(self):
        for head in ('master', 'a' * 39, 'a' * 41):
            with self.subTest(head=head):
                with self.assertRaises(ValueError):
                    self.sync(head)
                self.assertEqual(self.upstream.requests, [REFERENCE])
                self.assertEqual(self.entries(), [])
                self.upstream.requests.clear()

    def test_incomplete_leftover_snapshot_is_rebuilt_from_a_fresh_download(self):
        (self.state / FIRST).mkdir()
        (self.state / FIRST / 'LICENCE').write_bytes(b'')
        (self.state / 'current').symlink_to(FIRST)
        self.assertIn('snapshot is ready', self.sync(FIRST, upstream_archive(FIRST)))
        self.assertEqual(self.layout(), (FIRST, [FIRST, 'current']))
        rebuilt = self.state / FIRST
        self.assertEqual(sorted(path.relative_to(rebuilt).as_posix() for path in rebuilt.rglob('*') if path.is_file()),
                         sorted([*sync_acl4ssr.REQUIRED_FILES, 'metadata.json']))
        self.assertEqual((rebuilt / 'LICENCE').read_bytes(), b'rule a\n')


if __name__ == '__main__':
    unittest.main()
