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

final class Test_Rest_Ai_Activity extends BaseTestCase {

	private const LEDGER = __DIR__ . '/../../apps/desktop/runtime/mcp/ledger.php';

	public function set_up(): void {
		parent::set_up();
		putenv( 'CORTEXT_DESKTOP_MCP_LEDGER=' . self::LEDGER ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.runtime_configuration_putenv -- What the app does.
	}

	public function tear_down(): void {
		$dir = dirname( untrailingslashit( ABSPATH ) ) . '/.ai-tools';
		array_map( 'unlink', array( "{$dir}/.lock", "{$dir}/state.json", "{$dir}/activity.jsonl" ) );
		rmdir( $dir );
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
}
