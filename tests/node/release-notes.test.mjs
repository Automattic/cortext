import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
	buildReleaseNotes,
	findAbsorbedPullRequestNumbers,
	findMissingMilestonePullRequests,
	formatMissingMilestoneError,
	parsePullRequestNumber,
} from '../../scripts/release-notes.mjs';

const baseOptions = {
	milestone: '0.2.0',
	version: '0.2.0',
	strict: false,
	full: false,
};

function pullRequest( number, title, labels, login = 'github-actions[bot]' ) {
	return {
		number,
		title,
		html_url: `https://github.com/Automattic/cortext/pull/${ number }`,
		labels: labels.map( ( name ) => ( { name } ) ),
		user: { login },
	};
}

describe( 'release notes', () => {
	it( 'groups public release notes by type and area', () => {
		const notes = buildReleaseNotes(
			[
				pullRequest(
					10,
					'feat: add relation field',
					[ 'type: enhancement', 'area: collections' ],
					'zed'
				),
				pullRequest(
					11,
					'fix: restore sidebar trash',
					[ 'type: bug', 'area: shell' ],
					'amy'
				),
				pullRequest(
					12,
					'docs: update release process',
					[ 'type: docs', 'area: publishing' ],
					'amy'
				),
			],
			{ ...baseOptions, strict: true }
		);

		assert.equal(
			notes,
			`# Cortext 0.2.0

## Enhancements

### Collections

- Add relation field. ([#10](https://github.com/Automattic/cortext/pull/10))

## Bug fixes

### Shell

- Restore sidebar trash. ([#11](https://github.com/Automattic/cortext/pull/11))

## Contributors

@amy @zed

`
		);
	} );

	it( 'puts entries without exactly one supported area under Other without failing strict mode', () => {
		const notes = buildReleaseNotes(
			[
				pullRequest( 20, 'feat: add unclassified change', [
					'type: enhancement',
				] ),
				pullRequest( 21, 'feat: handle unknown area', [
					'type: enhancement',
					'area: mobile',
				] ),
				pullRequest( 22, 'feat: handle duplicate areas', [
					'type: enhancement',
					'area: canvas',
					'area: shell',
				] ),
				pullRequest( 23, 'feat: handle mixed known and unknown areas', [
					'type: enhancement',
					'area: collections',
					'area: mobile',
				] ),
			],
			{ ...baseOptions, strict: true }
		);

		assert.equal(
			notes,
			`# Cortext 0.2.0

## Enhancements

### Other

- Add unclassified change. ([#20](https://github.com/Automattic/cortext/pull/20))
- Handle unknown area. ([#21](https://github.com/Automattic/cortext/pull/21))
- Handle duplicate areas. ([#22](https://github.com/Automattic/cortext/pull/22))
- Handle mixed known and unknown areas. ([#23](https://github.com/Automattic/cortext/pull/23))

`
		);
	} );

	it( 'drops any conventional commit type from titles', () => {
		const notes = buildReleaseNotes(
			[
				pullRequest( 30, 'perf: fetch only the fields lists use', [
					'type: enhancement',
					'area: performance',
				] ),
				pullRequest( 31, 'refactor(shell)!: split the sidebar', [
					'type: enhancement',
					'area: shell',
				] ),
				pullRequest( 32, 'Desktop: keep the window size', [
					'type: bug',
					'area: desktop',
				] ),
			],
			baseOptions
		);

		assert.match( notes, /^- Fetch only the fields lists use\. /m );
		assert.match( notes, /^- Split the sidebar\. /m );
		assert.match( notes, /^- Desktop: keep the window size\. /m );
	} );

	it( 'uses product order for areas', () => {
		const notes = buildReleaseNotes(
			[
				pullRequest( 24, 'feat: add desktop app', [
					'type: enhancement',
					'area: desktop',
				] ),
				pullRequest( 25, 'feat: add shell setting', [
					'type: enhancement',
					'area: shell',
				] ),
				pullRequest( 26, 'feat: improve collection speed', [
					'type: enhancement',
					'area: performance',
				] ),
			],
			{ ...baseOptions, strict: true }
		);

		assert.ok(
			notes.indexOf( '### Shell' ) < notes.indexOf( '### Desktop' )
		);
		assert.ok(
			notes.indexOf( '### Desktop' ) < notes.indexOf( '### Performance' )
		);
	} );

	it( 'groups full release notes by type and area', () => {
		const notes = buildReleaseNotes(
			[
				pullRequest( 30, 'docs: clarify publishing setup', [
					'type: docs',
					'area: publishing',
				] ),
				pullRequest( 31, 'build: update desktop packaging', [
					'type: tooling',
					'area: desktop',
				] ),
				pullRequest( 32, 'internal: speed up perf fixtures', [
					'type: code quality',
					'area: performance',
				] ),
			],
			{ ...baseOptions, full: true, strict: true }
		);

		assert.match( notes, /## Documentation\n\n### Publishing/ );
		assert.match( notes, /## Tooling\n\n### Desktop/ );
		assert.match( notes, /## Code quality\n\n### Performance/ );
		assert.doesNotMatch( notes, /No public changelog entries/ );
	} );

	it( 'keeps strict mode focused on type labels', () => {
		assert.throws(
			() =>
				buildReleaseNotes(
					[
						pullRequest( 40, 'feat: miss type', [ 'area: shell' ] ),
						pullRequest( 41, 'feat: duplicate type', [
							'type: enhancement',
							'type: bug',
							'area: shell',
						] ),
					],
					{ ...baseOptions, strict: true }
				),
			( error ) => {
				assert.match(
					error.message,
					/#40 needs exactly one type:\* label; found none\./
				);
				assert.match(
					error.message,
					/#41 needs exactly one type:\* label; found type: enhancement, type: bug\./
				);
				return true;
			}
		);
	} );

	it( 'excludes dependency PRs from public release notes', () => {
		const notes = buildReleaseNotes(
			[
				pullRequest(
					50,
					'build(deps): bump undici in /apps/desktop',
					[ 'type: dependencies', 'javascript' ],
					'app/dependabot'
				),
			],
			{ ...baseOptions, strict: true }
		);

		assert.match(
			notes,
			/No public changelog entries were found for this milestone\./
		);
	} );

	it( 'puts dependency PRs under Dependencies in full release notes', () => {
		const notes = buildReleaseNotes(
			[
				pullRequest(
					51,
					'build(deps): bump nokogiri in /apps/desktop',
					[ 'type: dependencies', 'ruby' ],
					'app/dependabot'
				),
			],
			{ ...baseOptions, full: true, strict: true }
		);

		assert.equal(
			notes,
			`# Cortext 0.2.0

## Dependencies

### Other

- Bump nokogiri in /apps/desktop. ([#51](https://github.com/Automattic/cortext/pull/51))

`
		);
	} );

	it( 'rejects dependency PRs with a conflicting type label', () => {
		assert.throws(
			() =>
				buildReleaseNotes(
					[
						pullRequest(
							53,
							'build(deps): bump a conflicted package',
							[ 'type: dependencies', 'type: bug' ],
							'amy'
						),
					],
					{ ...baseOptions, strict: true }
				),
			/#53 needs exactly one type:\* label; found type: dependencies, type: bug\./
		);
	} );

	it( 'rejects dependency PRs with multiple type labels', () => {
		assert.throws(
			() =>
				buildReleaseNotes(
					[
						pullRequest( 55, 'build(deps): bump duplicate types', [
							'type: dependencies',
							'type: code quality',
						] ),
					],
					{ ...baseOptions, strict: true }
				),
			( error ) => {
				assert.match(
					error.message,
					/#55 needs exactly one type:\* label; found type: dependencies, type: code quality\./
				);
				return true;
			}
		);
	} );
} );

describe( 'release milestone check', () => {
	function merged( number, milestone, labels = [], login = 'amy' ) {
		return {
			...pullRequest( number, `Change ${ number }`, labels, login ),
			milestone: milestone ? { title: milestone } : null,
		};
	}

	it( 'reads the PR number from squash merge subjects', () => {
		assert.equal( parsePullRequestNumber( 'Fix: Retry (#791)' ), 791 );
		assert.equal(
			parsePullRequestNumber( 'chore: bump release to 0.7.0' ),
			null
		);
		assert.equal( parsePullRequestNumber( 'Revert (#12) for now' ), null );
	} );

	it( 'follows stacked PRs merged into a parent branch before it reached main', () => {
		const numbers = findAbsorbedPullRequestNumbers(
			[ 701 ],
			[
				{
					number: 701,
					baseRefName: 'main',
					headRefName: 'add/tree-picker',
					mergedAt: '2026-12-04T10:00:00Z',
				},
				{
					number: 707,
					baseRefName: 'add/tree-picker',
					headRefName: 'fix/quit-during-import',
					mergedAt: '2026-12-03T21:01:03Z',
				},
				{
					number: 708,
					baseRefName: 'fix/quit-during-import',
					headRefName: 'fix/quit-copy',
					mergedAt: '2026-12-03T20:00:00Z',
				},
				{
					number: 709,
					baseRefName: 'add/tree-picker',
					headRefName: 'add/later',
					mergedAt: '2026-12-05T10:00:00Z',
				},
			]
		);

		assert.deepEqual( numbers, [ 707, 708 ] );
	} );

	it( 'lists PRs without this milestone, skipping release: skip and bots', () => {
		const missing = findMissingMilestonePullRequests(
			[
				merged( 3, '0.8.0' ),
				merged( 1, null ),
				merged( 2, '0.7.0' ),
				merged( 4, null, [ 'release: skip' ] ),
				merged( 5, null, [], 'dependabot[bot]' ),
				merged( 6, null, [], 'app/dependabot' ),
			],
			'0.7.0'
		);

		assert.deepEqual(
			missing.map( ( pr ) => pr.number ),
			[ 1, 3 ]
		);
	} );

	it( 'lets a patch release carry PRs planned for a later release', () => {
		const missing = findMissingMilestonePullRequests(
			[
				merged( 1, '0.6.0' ),
				merged( 2, '0.5.2' ),
				merged( 3, '0.5.0' ),
				merged( 4, null ),
			],
			'0.5.1'
		);

		assert.deepEqual(
			missing.map( ( pr ) => pr.number ),
			[ 3, 4 ]
		);
	} );

	it( 'explains which PRs are missing and what to do', () => {
		assert.equal(
			formatMissingMilestoneError(
				[ merged( 1, null, [], 'zed' ), merged( 3, '0.8.0' ) ],
				{ milestone: '0.7.0', since: '0.6.0' }
			),
			`Pull requests merged since 0.6.0 are missing the 0.7.0 milestone:
- #1 Change 1 (@zed, no milestone)
- #3 Change 3 (@amy, milestone 0.8.0)

Add the 0.7.0 milestone or the "release: skip" label to each, then run Prepare release again.`
		);
	} );
} );
