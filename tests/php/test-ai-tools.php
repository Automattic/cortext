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
use Cortext\PostType\Document;
use Cortext\Rest\AiActivityController;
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

	/** What the adapter runs before and after a tool, a resource and a prompt. */
	private const CALLS = array(
		array( 'mcp_adapter_pre_tool_call', 'mcp_adapter_tool_call_result' ),
		array( 'mcp_adapter_pre_resource_read', 'mcp_adapter_resource_read_result' ),
		array( 'mcp_adapter_pre_prompt_get', 'mcp_adapter_prompt_get_result' ),
	);

	public function set_up(): void {
		parent::set_up();
		( new Document() )->register_post_type();
		( new AiTools() )->register();
		AiTools::turn( true );
	}

	public function tear_down(): void {
		delete_option( 'cortext_ai_tools_enabled' );
		( new AiTools() )->finish_answer( null );
		remove_all_filters( 'wp_pre_execute_ability' );
		foreach ( self::CALLS as $hooks ) {
			array_map( 'remove_all_filters', $hooks );
		}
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

	public function test_offers_nothing_until_someone_turns_it_on(): void {
		delete_option( 'cortext_ai_tools_enabled' );

		$this->assertFalse( AiTools::is_on() );
		$this->assertSame( self::GENERIC, $this->connect()['tools'] );
	}

	/** Covers other plugins' connections and the tool that runs any ability. */
	public function test_no_connection_reaches_cortext_while_it_is_off(): void {
		$this->register_cortext_abilities();
		$this->sign_in( 'administrator' );
		$read = static fn() => wp_get_ability( 'cortext/documents-query' )->execute( array() );

		foreach ( self::CALLS as $hooks ) {
			AiTools::turn( true );
			$this->assertArrayHasKey( 'items', $this->answer( $hooks, $read ) );

			AiTools::turn( false );
			$this->assertSame( 'cortext_ai_off', $this->answer( $hooks, $read )->get_error_code() );
			$this->assertSame( 'from another plugin', $this->answer( $hooks, static fn() => 'from another plugin' ) );
		}

		// Cortext itself still uses them.
		$this->assertArrayHasKey( 'items', $read() );
	}

	public function test_no_connection_can_make_changes(): void {
		$this->register_cortext_abilities();
		$this->sign_in( 'administrator' );

		foreach ( wp_get_abilities() as $ability ) {
			$name = $ability->get_name();
			if ( ! str_starts_with( $name, 'cortext/' ) || in_array( $name, self::READ, true ) ) {
				continue;
			}
			$result = $this->answer( self::CALLS[0], static fn() => $ability->execute( array() ) );
			$this->assertSame( 'cortext_ai_read_only', $result->get_error_code(), $name );
		}
	}

	public function test_holds_back_an_answer_when_it_is_turned_off_meanwhile(): void {
		$this->register_cortext_abilities();
		$this->sign_in( 'administrator' );

		foreach ( self::CALLS as $hooks ) {
			AiTools::turn( true );
			$result = $this->answer(
				$hooks,
				function () {
					$found = wp_get_ability( 'cortext/documents-query' )->execute( array() );
					$this->assertArrayHasKey( 'items', $found );
					AiTools::turn( false );
					return $found;
				}
			);
			$this->assertSame( 'cortext_ai_off', $result->get_error_code() );
		}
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

	/**
	 * The switch is the one the connections check too, next to the site.
	 *
	 * @runInSeparateProcess
	 * @preserveGlobalState disabled
	 */
	public function test_the_desktop_site_keeps_the_switch_next_to_it(): void {
		define( 'CORTEXT_DESKTOP', true );
		update_option( 'cortext_ai_tools_enabled', '1' );
		$this->assertFalse( AiTools::is_on() );

		putenv( 'CORTEXT_DESKTOP_MCP_LEDGER=' . dirname( __DIR__, 2 ) . '/apps/desktop/runtime/mcp/ledger.php' ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.runtime_configuration_putenv -- What the app does.
		$dir = dirname( untrailingslashit( ABSPATH ) ) . '/.ai-tools';
		$this->assertFalse( AiTools::is_on() );
		AiTools::turn( true );
		$this->assertTrue( AiTools::is_on() );
		$this->assertTrue( AiActivityController::ledger()->is_on() );

		array_map( 'unlink', array( "{$dir}/.lock", "{$dir}/state.json" ) );
		rmdir( $dir ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_rmdir
		putenv( 'CORTEXT_DESKTOP_MCP_LEDGER' ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.runtime_configuration_putenv -- Puts it back.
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
				'enabled' => true,
				'address' => null,
				'others'  => array(),
			),
			$this->request()->get_data()
		);

		$this->connect();
		$this->assertStringContainsString( 'mcp/mcp-adapter-default-server', $this->request()->get_data()['address'] );
	}

	public function test_only_admins_see_or_change_the_connection(): void {
		foreach ( array( 'editor', 'author', 'contributor', 'subscriber' ) as $role ) {
			$this->sign_in( $role );
			$this->assertSame( 403, $this->request()->get_status(), $role );
			$this->assertSame( 403, $this->request( false )->get_status(), $role );
		}
		$this->assertTrue( AiTools::is_on() );
	}

	public function test_admins_turn_it_off_and_on(): void {
		$this->sign_in( 'administrator' );
		foreach ( array( false, true ) as $enabled ) {
			$this->assertSame( $enabled, $this->request( $enabled )->get_data()['enabled'] );
			$this->assertSame( $enabled, AiTools::is_on() );
		}
	}

	/**
	 * Answers an app the way the adapter does.
	 *
	 * @param string[] $hooks What it runs before and after.
	 * @param callable $call  What the app asked for.
	 * @return mixed
	 */
	private function answer( array $hooks, callable $call ) {
		apply_filters( $hooks[0], array() ); // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.DynamicHooknameFound -- The adapter's filters.
		return apply_filters( $hooks[1], $call() ); // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.DynamicHooknameFound -- The adapter's filters.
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

	private function request( ?bool $enabled = null ): WP_REST_Response {
		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new AiToolsController() )->register();
		do_action( 'rest_api_init' );
		$request = new WP_REST_Request( null === $enabled ? 'GET' : 'PUT', '/cortext/v1/ai-tools' );
		if ( null !== $enabled ) {
			$request->set_param( 'enabled', $enabled );
		}
		return rest_do_request( $request );
	}
}
