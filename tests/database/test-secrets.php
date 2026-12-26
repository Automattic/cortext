<?php
/**
 * Where a saved secret can be found: nowhere but encrypted in its owner's
 * user meta. Also the move of the tokens Cortext 0.9.0 saved unencrypted.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Database;

use Cortext\Migrations;
use Cortext\Notion\Connection;
use Cortext\PostType\Document;
use Cortext\SecretStore;
use PHPUnit\Framework\TestCase;
use WP_REST_Request;

final class Test_Secrets extends TestCase {

	/** The only token the fake Notion answers. */
	private const TOKEN = 'cortext-e2e-fake-notion';

	private const STORE_KEY = 'cortext_secret_notion';

	/**
	 * User IDs by name.
	 *
	 * @var array<string,int>
	 */
	private static array $users = array();

	public static function setUpBeforeClass(): void {
		require_once dirname( __DIR__ ) . '/e2e/plugins/cortext-e2e-fake-notion.php';
		require_once ABSPATH . 'wp-admin/includes/user.php';

		foreach (
			array(
				'owner' => 'editor',
				'other' => 'editor',
				'admin' => 'administrator',
			) as $name => $role
		) {
			self::$users[ $name ] = (int) wp_insert_user(
				array(
					'user_login' => 'secrets-' . $name,
					'user_pass'  => 'password',
					'user_email' => "secrets-$name@example.org",
					'role'       => $role,
				)
			);
		}
	}

	public static function tearDownAfterClass(): void {
		wp_set_current_user( 1 );
		foreach ( self::$users as $user_id ) {
			wp_delete_user( $user_id );
		}
		foreach ( get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'any',
				'numberposts' => -1,
			)
		) as $post ) {
			wp_delete_post( $post->ID, true );
		}
	}

	protected function setUp(): void {
		wp_set_current_user( self::$users['owner'] );
	}

	protected function tearDown(): void {
		remove_all_filters( 'salt' );
		remove_all_filters( 'update_user_metadata' );
		foreach ( self::$users as $user_id ) {
			delete_user_meta( $user_id, Connection::META_KEY );
			delete_user_meta( $user_id, self::STORE_KEY );
		}
		update_option( Migrations::SECRETS_OPTION, CORTEXT_VERSION );
	}

	public function test_a_planted_token_shows_up_nowhere(): void {
		$log         = (string) tempnam( sys_get_temp_dir(), 'cortext-log' );
		$previous    = ini_set( 'error_log', $log ); // phpcs:ignore WordPress.PHP.IniSet.Risky
		$ignore_args = ini_set( 'zend.exception_ignore_args', '0' ); // phpcs:ignore WordPress.PHP.IniSet.Risky
		$outputs     = array();

		// Saved the way 0.9.0 did, then moved.
		$this->save_as_0_9_0( self::$users['owner'] );
		$this->assertNotSame( array(), $this->tables_with_the_token(), 'The search finds a token that is there.' );
		$this->update_cortext();

		$answers = array( $this->rest( 'PUT', '/cortext/v1/notion/connection', array( 'token' => self::TOKEN ) ) );
		$job     = $this->rest( 'POST', '/cortext/v1/notion/import/start', array( 'page_id' => 'e2e00000-0000-4000-8000-000000000001' ) );
		$this->assertArrayHasKey( 'job_id', $job );
		$answers[] = $job;
		for ( $tick = 0; $tick < 100; $tick++ ) {
			$answers[] = $this->rest( 'POST', '/cortext/v1/notion/import/' . $job['job_id'] . '/tick' );
			if ( empty( end( $answers )['has_more'] ) ) {
				break;
			}
		}
		$document_id = (int) $job['document_id'];
		$this->assertSame( 'E2E handbook', get_post( $document_id )->post_title );
		$this->assertStringContainsString( 'cortext-mention', get_post( $document_id )->post_content );

		wp_update_post(
			array(
				'ID'           => $document_id,
				'post_content' => 'Another version',
			)
		);
		$this->assertNotEmpty( wp_get_post_revisions( $document_id ) );

		// Notion turns the request down, and then doesn't answer at all.
		foreach ( array( array( 'response' => array( 'code' => 500 ), 'body' => '', 'headers' => array() ), new \WP_Error( 'http_request_failed', 'Timed out' ) ) as $failure ) { // phpcs:ignore WordPress.Arrays.ArrayDeclarationSpacing.AssociativeArrayFound
			$fail      = static fn() => $failure;
			add_filter( 'pre_http_request', $fail, 20 );
			$answers[] = $this->rest( 'GET', '/cortext/v1/notion/pages' );
			remove_filter( 'pre_http_request', $fail, 20 );
		}

		// Something breaks while the token is being saved.
		$break = static function ( $check, $user_id, $key ) {
			if ( self::STORE_KEY === $key ) {
				throw new \RuntimeException( 'Broken' );
			}
			return $check;
		};
		add_filter( 'update_user_metadata', $break, 10, 3 );
		try {
			( new Connection( self::$users['owner'] ) )->save( self::TOKEN, '' );
			$this->fail( 'Saving should have broken.' );
		} catch ( \RuntimeException $e ) {
			// Before PHP 8.2 nothing hides arguments, but the text of a trace
			// cuts them to 15 characters.
			error_log( (string) $e ); // phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log
			if ( PHP_VERSION_ID >= 80200 ) {
				$outputs['error arguments'] = print_r( array_column( $e->getTrace(), 'args' ), true ); // phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_print_r
			}
		}
		remove_filter( 'update_user_metadata', $break, 10 );

		foreach ( self::$users as $name => $user_id ) {
			wp_set_current_user( $user_id );
			foreach (
				array(
					'/cortext/v1/notion/connection' => array(),
					'/cortext/v1/imports'           => array(),
					'/wp/v2/users'                  => array( 'context' => 'edit' ),
					'/wp/v2/users/' . self::$users['owner'] => array( 'context' => 'edit' ),
					'/wp/v2/settings'               => array(),
					'/wp/v2/crtxt_documents/' . $document_id => array( 'context' => 'edit' ),
					'/wp/v2/crtxt_documents/' . $document_id . '/revisions' => array( 'context' => 'edit' ),
				) as $route => $params
			) {
				$answers[ "$name $route" ] = $this->rest( 'GET', $route, $params );
			}
			$outputs[ "page for $name" ] = $this->page();
			$this->assertStringContainsString( 'cortext', $outputs[ "page for $name" ] );
		}

		$outputs['REST answers'] = (string) wp_json_encode( $answers );
		$outputs['log']          = (string) file_get_contents( $log );
		$outputs['export']       = $this->export();
		$outputs['their data']   = (string) wp_json_encode( wp_user_personal_data_exporter( 'secrets-owner@example.org' ) );
		ini_set( 'error_log', (string) $previous ); // phpcs:ignore WordPress.PHP.IniSet.Risky
		ini_set( 'zend.exception_ignore_args', (string) $ignore_args ); // phpcs:ignore WordPress.PHP.IniSet.Risky
		unlink( $log );

		$this->assertStringContainsString( 'Broken', $outputs['log'] );
		$this->assertStringContainsString( 'E2E handbook', $outputs['export'] );
		foreach ( $outputs as $where => $output ) {
			$this->assertNotSame( '', $output, $where );
			$this->assertStringNotContainsString( self::TOKEN, $output, $where );
			$this->assertStringNotContainsString( base64_encode( self::TOKEN ), $output, $where ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode
			$stored = (string) get_user_meta( self::$users['owner'], self::STORE_KEY, true );
			$this->assertStringNotContainsString( $stored, $output, "$where, encrypted" );
		}
		$this->assertSame( array(), $this->tables_with_the_token() );
		$this->assertSame( self::TOKEN, ( new Connection( self::$users['owner'] ) )->token() );
	}

	public function test_updating_moves_everyones_token(): void {
		$this->save_as_0_9_0( self::$users['owner'] );
		$this->save_as_0_9_0( self::$users['other'] );

		$this->update_cortext();

		$this->assertSame( array(), $this->tables_with_the_token() );
		foreach ( array( 'owner', 'other' ) as $name ) {
			$connection = new Connection( self::$users[ $name ] );
			$this->assertSame( self::TOKEN, $connection->token() );
			$this->assertSame( 'Acme', $connection->to_response()['workspace_name'] );
			$this->assertSame( 1700000000, $connection->to_response()['connected_at'] );
		}
		$this->assertNull( ( new Connection( self::$users['admin'] ) )->token() );
	}

	/**
	 * A move can fail before the encrypted copy is saved or before the
	 * unencrypted one is taken out.
	 *
	 * @dataProvider keys_that_fail
	 *
	 * @param string $failing Meta key that can't be saved.
	 */
	public function test_a_failed_move_keeps_the_token_and_is_tried_again( string $failing ): void {
		$this->save_as_0_9_0( self::$users['owner'] );
		$fail = static fn( $check, $user_id, $key ) => $failing === $key ? false : $check;
		add_filter( 'update_user_metadata', $fail, 10, 3 );

		$this->update_cortext();

		$this->assertSame( self::TOKEN, ( new Connection( self::$users['owner'] ) )->token() );
		$this->assertTrue( ( new Connection( self::$users['owner'] ) )->to_response()['connected'] );

		remove_filter( 'update_user_metadata', $fail, 10 );
		( new Migrations() )->run();

		$this->assertSame( array(), $this->tables_with_the_token() );
		$this->assertSame( self::TOKEN, ( new Connection( self::$users['owner'] ) )->token() );

		$moved = get_user_meta( self::$users['owner'], self::STORE_KEY, true );
		$this->update_cortext();
		$this->assertSame( $moved, get_user_meta( self::$users['owner'], self::STORE_KEY, true ), 'Moving again changes nothing.' );
	}

	public static function keys_that_fail(): array {
		return array(
			'saving the encrypted copy'       => array( self::STORE_KEY ),
			'taking out the unencrypted copy' => array( Connection::META_KEY ),
		);
	}

	public function test_going_back_to_0_9_0_asks_again_and_the_newer_token_wins(): void {
		( new Connection( self::$users['owner'] ) )->save( 'ntn_first', 'Acme' );

		// What 0.9.0 reads.
		$meta = get_user_meta( self::$users['owner'], Connection::META_KEY, true );
		$this->assertArrayNotHasKey( 'token', $meta );

		// Entered again there, before updating again.
		$this->save_as_0_9_0( self::$users['owner'] );
		$this->update_cortext();

		$this->assertSame( self::TOKEN, ( new Connection( self::$users['owner'] ) )->token() );
		$this->assertSame( array(), $this->tables_with_the_token() );
	}

	public function test_deleting_cortext_removes_every_secret_and_no_document(): void {
		( new Connection( self::$users['owner'] ) )->save( self::TOKEN, 'Acme' );
		( new SecretStore( self::$users['other'] ) )->set( 'another', 'secret' );
		$this->save_as_0_9_0( self::$users['admin'] );
		update_user_meta( self::$users['owner'], 'cortext_favorites', array( 1 ) );
		$document_id = wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_title'  => 'Stays',
				'post_status' => 'private',
			)
		);

		define( 'WP_UNINSTALL_PLUGIN', 'cortext/cortext.php' );
		require dirname( __DIR__, 2 ) . '/uninstall.php';

		global $wpdb;
		$left = $wpdb->get_col( "SELECT meta_key FROM $wpdb->usermeta WHERE meta_key LIKE 'cortext_secret_%' OR meta_key LIKE 'cortext_notion%'" );
		$this->assertSame( array(), $left );
		$this->assertSame( array( 1 ), get_user_meta( self::$users['owner'], 'cortext_favorites', true ) );
		$this->assertSame( 'Stays', get_post( $document_id )->post_title );
	}

	public function test_deleting_a_person_removes_their_secrets(): void {
		$user_id = (int) wp_insert_user(
			array(
				'user_login' => 'secrets-leaves',
				'user_pass'  => 'password',
				'role'       => 'editor',
			)
		);
		( new SecretStore( $user_id ) )->set( 'notion', self::TOKEN );

		wp_delete_user( $user_id );

		global $wpdb;
		$this->assertSame( '0', (string) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM $wpdb->usermeta WHERE user_id = %d", $user_id ) ) );
	}

	private function save_as_0_9_0( int $user_id ): void {
		update_user_meta(
			$user_id,
			Connection::META_KEY,
			array(
				'token'          => self::TOKEN,
				'workspace_name' => 'Acme',
				'connected_at'   => 1700000000,
			)
		);
	}

	private function update_cortext(): void {
		update_option( Migrations::VERSION_OPTION, Migrations::DATA_VERSION );
		update_option( Migrations::SECRETS_OPTION, '0.9.0-before' );
		( new Migrations() )->run();
	}

	/**
	 * Tables where any column of any row contains the token.
	 *
	 * @return string[]
	 */
	private function tables_with_the_token(): array {
		global $wpdb, $table_prefix;

		$found = array();
		foreach ( $wpdb->get_col( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $table_prefix ) . '%' ) ) as $table ) {
			$rows = $wpdb->get_results( $wpdb->prepare( 'SELECT * FROM %i', $table ), ARRAY_A );
			foreach ( $rows as $row ) {
				if ( str_contains( implode( "\n", array_map( 'strval', $row ) ), self::TOKEN ) ) {
					$found[] = $table;
					break;
				}
			}
		}
		return $found;
	}

	private function rest( string $method, string $route, array $params = array() ): array {
		$request = new WP_REST_Request( $method, $route );
		foreach ( $params as $name => $value ) {
			$request->set_param( $name, $value );
		}
		return (array) rest_get_server()->response_to_data( rest_do_request( $request ), true );
	}

	private function page(): string {
		require_once ABSPATH . 'wp-admin/includes/admin.php';
		set_current_screen( 'toplevel_page_cortext' );
		// Print everything again for each person.
		wp_scripts()->done = array();
		$remove_build = $this->add_missing_build();
		ob_start();
		try {
			do_action( 'admin_enqueue_scripts', 'toplevel_page_cortext' );
			wp_print_scripts( wp_scripts()->queue );
			wp_print_footer_scripts();
		} finally {
			$page = (string) ob_get_clean();
			$remove_build();
		}
		set_current_screen( 'front' );
		return $page;
	}

	/**
	 * The page needs the list of scripts that the build makes, and these tests
	 * also run without a build. `wp-api-fetch` carries the REST answers that
	 * the page brings with it.
	 *
	 * @return callable Removes what was added.
	 */
	private function add_missing_build(): callable {
		$directory = CORTEXT_PATH . 'build';
		$manifest  = $directory . '/index.asset.php';
		if ( file_exists( $manifest ) ) {
			return static function (): void {};
		}
		$added_directory = ! is_dir( $directory ) && mkdir( $directory ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_mkdir
		file_put_contents( $manifest, "<?php\nreturn array( 'dependencies' => array( 'wp-api-fetch' ), 'version' => 'test' );\n" ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents
		return static function () use ( $directory, $manifest, $added_directory ): void {
			unlink( $manifest );
			if ( $added_directory ) {
				rmdir( $directory ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_rmdir
			}
		};
	}

	private function export(): string {
		require_once ABSPATH . 'wp-admin/includes/export.php';
		ob_start();
		@export_wp( array( 'content' => 'all' ) ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged -- It sends headers.
		return (string) ob_get_clean();
	}
}
