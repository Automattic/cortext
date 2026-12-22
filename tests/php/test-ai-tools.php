<?php
/**
 * Tests for what AI tools are offered over MCP, and the page that shows it.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Abilities\Abilities;
use Cortext\Abilities\AiTools;
use Cortext\Abilities\DocumentGet;
use Cortext\Abilities\WriteAbilities;
use Cortext\Rest\AiToolsController;
use WorDBless\BaseTestCase;
use WP_Abilities_Registry;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;

// The MCP Adapter isn't part of the test site, so this stands in for its rule.
require_once __DIR__ . '/fixtures/class-mcpabilityexposure.php';

final class Test_Ai_Tools extends BaseTestCase {

	private const GENERIC = array( 'mcp-adapter/discover-abilities', 'mcp-adapter/get-ability-info', 'mcp-adapter/execute-ability' );

	private const READ = array(
		'cortext/documents-query',
		'cortext/document-get',
		'cortext/collections-query',
		'cortext/collection-documents-query',
	);

	public function set_up(): void {
		parent::set_up();
		( new AiTools() )->register();
	}

	public function tear_down(): void {
		foreach ( array( 'other/look', 'other/erase', 'other/unsaid', 'other/private', 'other/added' ) as $name ) {
			if ( wp_has_ability( $name ) ) {
				wp_unregister_ability( $name );
			}
		}
		remove_all_filters( 'mcp_adapter_default_server_config' );
		( new AiTools() )->remember_connection( null );
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_only_offers_abilities_that_read(): void {
		$this->register_cortext_abilities();
		$tools = $this->connect()['tools'];

		$this->assertSame( array( ...self::GENERIC, ...self::READ ), $tools );
		foreach ( self::READ as $name ) {
			$this->assertTrue( wp_get_ability( $name )->get_meta_item( 'annotations' )['readonly'], $name );
		}
		// The app still has the others.
		$this->assertTrue( wp_has_ability( 'cortext/document-create' ) );
	}

	/**
	 * Constants can't be undone, so this needs a process of its own.
	 *
	 * @runInSeparateProcess
	 * @preserveGlobalState disabled
	 */
	public function test_the_desktop_site_only_offers_cortext(): void {
		define( 'CORTEXT_DESKTOP', true );
		( new AiTools() )->register();

		$config = $this->connect(
			array(
				'resources' => array( 'other/look' ),
				'prompts'   => array( 'other/erase' ),
			)
		);

		$this->assertSame( self::READ, $config['tools'] );
		$this->assertSame( array(), $config['resources'] );
		$this->assertSame( array(), $config['prompts'] );

		$this->assertFalse( AiTools::is_available() );
		putenv( 'CORTEXT_DESKTOP_MCP_COMMAND=php relay.php site' ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.runtime_configuration_putenv -- What the app does.
		$this->assertTrue( AiTools::is_available() );
		$this->assertSame( 'php relay.php site', AiTools::command() );
		putenv( 'CORTEXT_DESKTOP_MCP_COMMAND' ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.runtime_configuration_putenv -- Puts it back.
	}

	public function test_lists_what_else_the_connection_offers(): void {
		$this->register_cortext_abilities();
		$this->register_other( 'other/look', true, true );
		$this->register_other( 'other/erase', false, true );
		$this->register_other( 'other/unsaid', null, true );
		$this->register_other( 'other/private', false, false );
		$this->register_other( 'other/added', false, false );
		add_filter(
			'mcp_adapter_default_server_config',
			static function ( array $config ): array {
				$config['tools'][] = 'other/added';
				return $config;
			},
			20
		);
		$this->connect();

		$others = array_column( AiTools::others(), 'changes', 'name' );
		$names  = array_values( array_filter( array_keys( $others ), static fn( string $name ): bool => str_starts_with( $name, 'other/' ) || str_starts_with( $name, 'cortext/' ) ) );

		$this->assertSame( array( 'other/added', 'other/erase', 'other/unsaid', 'other/look' ), $names );
		$this->assertTrue( $others['other/unsaid'] );
		$this->assertFalse( $others['other/look'] );
	}

	/** The adapter lets a filter return only the settings it changes. */
	public function test_works_when_another_plugin_returns_only_its_settings(): void {
		$this->register_other( 'other/look', true, true );
		$only_name = static fn(): array => array( 'server_name' => 'My site' );

		add_filter( 'mcp_adapter_default_server_config', $only_name, 5 );
		$this->assertSame( array( ...self::GENERIC, ...self::READ ), $this->connect()['tools'] );

		add_filter( 'mcp_adapter_default_server_config', $only_name, 20 );
		$this->connect();
		$this->assertStringContainsString( 'mcp/mcp-adapter-default-server', AiTools::address() );
		$this->assertSame( array( 'other/look' ), array_values( array_filter( array_column( AiTools::others(), 'name' ), static fn( string $name ): bool => str_starts_with( $name, 'other/' ) ) ) );
	}

	public function test_public_abilities_are_out_of_reach_without_the_tool_that_runs_them(): void {
		$this->register_other( 'other/erase', false, true );
		$this->connect( array( 'tools' => array() ) );

		$this->assertSame( array(), AiTools::others() );
	}

	public function test_admins_see_the_connection(): void {
		$this->sign_in( 'administrator' );
		$this->assertSame(
			array(
				'address' => null,
				'command' => null,
				'others'  => array(),
			),
			$this->request()->get_data()
		);

		$this->connect();
		$this->assertStringContainsString( 'mcp/mcp-adapter-default-server', $this->request()->get_data()['address'] );
	}

	public function test_only_admins_see_the_connection(): void {
		foreach ( array( 'editor', 'author', 'contributor', 'subscriber' ) as $role ) {
			$this->sign_in( $role );
			$this->assertSame( 403, $this->request()->get_status(), $role );
		}
	}

	/**
	 * Sets the connection up the way the adapter does.
	 *
	 * @param array<string,mixed> $config Settings that differ from its own.
	 * @return array<string,mixed>
	 */
	private function connect( array $config = array() ): array {
		return apply_filters(
			'mcp_adapter_default_server_config', // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- The adapter's filter.
			$config + array(
				'server_route_namespace' => 'mcp',
				'server_route'           => 'mcp-adapter-default-server',
				'tools'                  => self::GENERIC,
				'resources'              => array(),
				'prompts'                => array(),
			)
		);
	}

	private function register_cortext_abilities(): void {
		$registry = WP_Abilities_Registry::get_instance();
		if ( wp_has_ability( 'cortext/document-get' ) && wp_has_ability( 'cortext/document-create' ) ) {
			return;
		}
		// The registry fires its hooks once per process, so another test class
		// may have built it without some of these.
		foreach ( wp_get_abilities() as $ability ) {
			if ( str_starts_with( $ability->get_name(), 'cortext/' ) ) {
				wp_unregister_ability( $ability->get_name() );
			}
		}
		remove_all_actions( 'wp_abilities_api_init' );
		( new Abilities() )->register();
		( new DocumentGet() )->register();
		( new WriteAbilities() )->register();
		if ( ! wp_has_ability_category( Abilities::CATEGORY ) ) {
			do_action( 'wp_abilities_api_categories_init', \WP_Ability_Categories_Registry::get_instance() );
		}
		do_action( 'wp_abilities_api_init', $registry );
	}

	private function register_other( string $name, ?bool $is_readonly, bool $is_public ): void {
		$this->register_cortext_abilities();
		$register = static function () use ( $name, $is_readonly, $is_public ): void {
			wp_register_ability(
				$name,
				array(
					'label'               => $name,
					'description'         => $name,
					'category'            => Abilities::CATEGORY,
					'execute_callback'    => '__return_true',
					'permission_callback' => '__return_true',
					'meta'                => array(
						'annotations' => array( 'readonly' => $is_readonly ),
						'public'      => $is_public,
					),
				)
			);
		};
		remove_all_actions( 'wp_abilities_api_init' );
		add_action( 'wp_abilities_api_init', $register );
		do_action( 'wp_abilities_api_init', WP_Abilities_Registry::get_instance() );
		remove_action( 'wp_abilities_api_init', $register );
	}

	private function sign_in( string $role ): void {
		wp_set_current_user(
			(int) wp_insert_user(
				array(
					'user_login' => uniqid( 'cortext_', false ),
					'user_pass'  => 'password',
					'role'       => $role,
				)
			)
		);
	}

	private function request(): WP_REST_Response {
		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new AiToolsController() )->register();
		do_action( 'rest_api_init' );
		return rest_do_request( new WP_REST_Request( 'GET', '/cortext/v1/ai-tools' ) );
	}
}
