<?php
/**
 * Tests for a site whose MCP Adapter is older than the ones Cortext works with.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Abilities\AiTools;
use WorDBless\BaseTestCase;

final class Test_Ai_Tools_Old_Adapter extends BaseTestCase {

	/**
	 * In its own process, because other tests load a stand-in for the class
	 * that 0.6.0 added.
	 *
	 * @runInSeparateProcess
	 * @preserveGlobalState disabled
	 */
	public function test_an_adapter_before_0_6_0_counts_as_none(): void {
		$tools = new AiTools();
		$tools->register();
		AiTools::turn( true );
		$config = array(
			'server_id'              => 'mcp-adapter-default-server',
			'server_route_namespace' => 'mcp',
			'server_route'           => 'mcp-adapter-default-server',
			'tools'                  => array( 'mcp-adapter/discover-abilities' ),
		);

		$this->assertSame( $config, apply_filters( 'mcp_adapter_default_server_config', $config ) );
		$this->assertNull( AiTools::address() );
		$this->assertSame( array(), AiTools::others() );
	}
}
