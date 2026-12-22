<?php
/**
 * Tests for what AI tools are offered over MCP, and the setting that decides.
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
		delete_option( AiTools::CHANGES_OPTION );
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_only_offers_reading_until_the_site_allows_changes(): void {
		$this->assertSame( array( ...self::GENERIC, ...self::READ ), $this->connect()['tools'] );

		AiTools::set_can_change( true );
		$tools = $this->connect()['tools'];
		$this->assertSame( self::READ, array_values( array_intersect( $tools, self::READ ) ) );
		$this->assertContains( 'cortext/document-create', $tools );
		$this->assertContains( 'cortext/document-archive', $tools );
		$this->assertNotContains( 'cortext/document-trash', $tools );

		AiTools::set_can_change( false );
		$this->assertSame( array( ...self::GENERIC, ...self::READ ), $this->connect()['tools'] );
	}

	public function test_every_tool_is_an_ability_and_only_the_read_ones_are_read_only(): void {
		$this->register_cortext_abilities();
		AiTools::set_can_change( true );

		foreach ( array_diff( $this->connect()['tools'], self::GENERIC ) as $name ) {
			$ability = wp_get_ability( $name );
			$this->assertNotNull( $ability, $name );
			$this->assertSame( in_array( $name, self::READ, true ), $ability->get_meta_item( 'annotations' )['readonly'], $name );
		}
	}

	public function test_the_setting_leaves_the_abilities_registered(): void {
		$this->register_cortext_abilities();
		AiTools::set_can_change( false );
		$this->connect();

		$this->assertTrue( wp_has_ability( 'cortext/document-create' ) );
		$this->assertTrue( wp_has_ability( 'cortext/document-trash' ) );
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

	public function test_public_abilities_are_out_of_reach_without_the_tool_that_runs_them(): void {
		$this->register_other( 'other/erase', false, true );
		$this->connect( array( 'tools' => array() ) );

		$this->assertSame( array(), AiTools::others() );
	}

	public function test_admins_read_and_change_the_setting(): void {
		$this->sign_in( 'administrator' );
		$settings = $this->request( 'GET' )->get_data();
		$this->assertNull( $settings['address'] );
		$this->assertNull( $settings['command'] );
		$this->assertFalse( $settings['changes'] );
		$this->assertSame( array(), $settings['others'] );

		$this->connect();
		$this->assertTrue( $this->request( 'PUT', array( 'changes' => true ) )->get_data()['changes'] );
		$this->assertTrue( AiTools::can_change() );
		$this->assertStringContainsString( 'mcp/mcp-adapter-default-server', $this->request( 'GET' )->get_data()['address'] );
	}

	public function test_only_admins_reach_the_setting(): void {
		foreach ( array( 'editor', 'author', 'contributor', 'subscriber' ) as $role ) {
			$this->sign_in( $role );
			$this->assertSame( 403, $this->request( 'GET' )->get_status(), $role );
			$this->assertSame( 403, $this->request( 'PUT', array( 'changes' => true ) )->get_status(), $role );
		}
		$this->assertFalse( AiTools::can_change() );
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

	/**
	 * Calls the settings route.
	 *
	 * @param string              $method HTTP method.
	 * @param array<string,mixed> $params Body.
	 */
	private function request( string $method, array $params = array() ): WP_REST_Response {
		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new AiToolsController() )->register();
		do_action( 'rest_api_init' );
		$request = new WP_REST_Request( $method, '/cortext/v1/ai-tools' );
		$request->set_body_params( $params );
		return rest_do_request( $request );
	}
}
