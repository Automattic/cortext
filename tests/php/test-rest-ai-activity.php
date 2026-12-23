<?php
/**
 * Tests for what the desktop app shows about the AI tools connected to it.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Rest\AiActivityController;
use WorDBless\BaseTestCase;
use WP_REST_Request;

final class Test_Rest_Ai_Activity extends BaseTestCase {

	private const LEDGER = __DIR__ . '/../../apps/desktop/runtime/mcp/ledger.php';

	public function set_up(): void {
		parent::set_up();
		putenv( 'CORTEXT_DESKTOP_MCP_LEDGER=' . self::LEDGER ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.runtime_configuration_putenv -- What the app does.
	}

	public function tear_down(): void {
		$dir = dirname( untrailingslashit( ABSPATH ) ) . '/.ai-tools';
		array_map( 'unlink', array_filter( array( "{$dir}/.lock", "{$dir}/state.json", "{$dir}/activity.jsonl" ), 'is_file' ) );
		rmdir( $dir ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_rmdir
		putenv( 'CORTEXT_DESKTOP_MCP_LEDGER' ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.runtime_configuration_putenv -- Puts it back.
		parent::tear_down();
	}

	public function test_sessions_that_read_nothing_do_not_push_out_the_ones_that_did(): void {
		$ledger   = AiActivityController::ledger();
		$sessions = array();
		for ( $i = 0; $i < 30; $i++ ) {
			$sessions[ "s{$i}" ] = array(
				'connection' => 'abc',
				'since'      => time() - 100 + $i,
			);
		}
		$ledger->change( static fn( array $state ): array => array( 'sessions' => $sessions ) + $state );
		$ledger->record(
			array(
				'session'     => 's0',
				'failed'      => false,
				'collections' => 3,
			)
		);
		$ledger->record(
			array(
				'session' => 's1',
				'failed'  => true,
				'opened'  => 7,
			)
		);

		$shown = ( new AiActivityController() )->get_activity()->get_data()['sessions'];

		$this->assertSame( array( 's0' ), array_column( $shown, 'id' ) );
		$this->assertSame( 3, $shown[0]['collections'] );
	}

	public function test_documents_seen_in_a_collection_count_apart(): void {
		$ledger = AiActivityController::ledger();
		$ledger->change(
			static fn( array $state ): array => array(
				'sessions' => array(
					's0' => array(
						'connection' => 'abc',
						'since'      => time(),
					),
				),
			) + $state
		);
		foreach (
			array(
				array( 'opened' => 1 ),
				array(
					'collection' => 9,
					'found'      => array( 1, 2, 3 ),
				),
				array(
					'search' => 'plan',
					'found'  => array( 1, 2, 4 ),
				),
			) as $entry
		) {
			$ledger->record(
				$entry + array(
					'session' => 's0',
					'failed'  => false,
				)
			);
		}

		$shown = ( new AiActivityController() )->get_activity()->get_data()['sessions'][0];

		$this->assertSame( 2, $shown['rows'] );
		$this->assertSame( 1, $shown['found'] );
	}

	public function test_nothing_reads_until_it_is_turned_on(): void {
		$ledger = AiActivityController::ledger();
		// What the app left here before there was a switch.
		$ledger->change(
			static fn(): array => array(
				'connections' => array(
					'abc' => array(
						'client'  => 'claude-code',
						'state'   => 'allowed',
						'since'   => time(),
						'known'   => true,
						'roots'   => null,
						'program' => array(),
					),
				),
				'sessions'    => array(
					's0' => array(
						'connection' => 'abc',
						'since'      => time(),
					),
				),
			)
		);
		$state = static fn(): string => $ledger->access( 's0' )['state'];
		$this->assertSame( 'off', $state() );
		$this->assertFalse( ( new AiActivityController() )->get_activity()->get_data()['enabled'] );

		$this->assertTrue( $this->turn( true )['enabled'] );
		$this->assertSame( 'allowed', $state() );

		$off = $this->turn( false );
		$this->assertFalse( $off['enabled'] );
		$this->assertSame( array( 'allowed' ), array_column( $off['connections'], 'state' ) );
		$this->assertSame( 'off', $state() );
	}

	/**
	 * Turns it on or off like Settings does.
	 *
	 * @param bool $on Whether apps can read.
	 * @return array<string,mixed>
	 */
	private function turn( bool $on ): array {
		$request = new WP_REST_Request( 'PUT', '/cortext/v1/ai-tools/activity' );
		$request->set_param( 'enabled', $on );
		return ( new AiActivityController() )->turn( $request )->get_data();
	}
}
