<?php
/**
 * What AI tools can do with Cortext over MCP.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Abilities;

defined( 'ABSPATH' ) || exit;

use Cortext\Runtime\Features;
use WP\MCP\Abilities\McpAbilityExposure;
use WP_Ability;

/**
 * Adds Cortext's abilities to the connection that WordPress's MCP Adapter
 * plugin sets up for the whole site. Does nothing without that plugin.
 *
 * The abilities themselves stay registered whatever the setting says, since
 * the app uses them too. The setting only decides which ones the connection
 * offers; a tool it doesn't offer can't be called by name either.
 */
final class AiTools {

	public const CHANGES_OPTION = 'cortext_ai_tools_changes';

	/** Always offered. */
	private const READ = array(
		'cortext/documents-query',
		'cortext/document-get',
		'cortext/collections-query',
		'cortext/collection-documents-query',
	);

	/**
	 * Offered when the site lets AI tools make changes. Moving to Trash is left
	 * out: no ability brings a document back, and WordPress empties the Trash
	 * on its own after a while. Archiving can be undone.
	 */
	private const CHANGE = array(
		'cortext/document-create',
		'cortext/collection-document-create',
		'cortext/document-update',
		'cortext/document-rename',
		'cortext/document-move',
		'cortext/document-archive',
		'cortext/document-unarchive',
	);

	/** The adapter's own tools, which find and run any public ability. */
	private const GENERIC = array(
		'mcp-adapter/discover-abilities',
		'mcp-adapter/get-ability-info',
		'mcp-adapter/execute-ability',
	);

	/**
	 * What the site's connection offers, or null when there's no connection.
	 *
	 * @var array<string,mixed>|null
	 */
	private static ?array $connection = null;

	public function register(): void {
		add_filter( 'mcp_adapter_default_server_config', array( $this, 'add_tools' ) );
		add_filter( 'mcp_adapter_default_server_config', array( $this, 'remember_connection' ), PHP_INT_MAX );
	}

	/**
	 * Adds one tool per ability, so an AI tool can ask before each kind of
	 * change. On the web the connection belongs to the site, so what others
	 * offer stays. The desktop site only exists for Cortext, so nothing else is
	 * offered there.
	 *
	 * @param mixed $config Connection settings.
	 * @return mixed
	 */
	public function add_tools( $config ) {
		if ( ! is_array( $config ) ) {
			return $config;
		}

		$tools = self::can_change() ? array_merge( self::READ, self::CHANGE ) : self::READ;
		if ( ( new Features() )->is_desktop() ) {
			$config['tools']     = $tools;
			$config['resources'] = array();
			$config['prompts']   = array();
			return $config;
		}

		$config['tools'] = array_merge( $config['tools'] ?? array(), $tools );
		return $config;
	}

	/**
	 * Keeps the final settings, to tell what else the connection offers.
	 *
	 * @param mixed $config Connection settings.
	 * @return mixed
	 */
	public function remember_connection( $config ) {
		self::$connection = is_array( $config ) ? $config : null;
		return $config;
	}

	public static function can_change(): bool {
		return 'on' === get_option( self::CHANGES_OPTION );
	}

	/**
	 * Saves the choice as on/off: update_option() skips a `false` it can't
	 * tell from a missing option.
	 *
	 * @param bool $enabled Whether AI tools can change documents.
	 */
	public static function set_can_change( bool $enabled ): void {
		update_option( self::CHANGES_OPTION, $enabled ? 'on' : 'off', false );
	}

	/**
	 * Whether AI tools can use this site. The desktop app gives the command that
	 * connects them; any other site can have the adapter.
	 */
	public static function is_available(): bool {
		return ! ( new Features() )->is_desktop() || null !== self::command();
	}

	/**
	 * What starts the connection with the desktop site, which has no address
	 * that other programs can use.
	 */
	public static function command(): ?string {
		$command = ( new Features() )->is_desktop() ? getenv( 'CORTEXT_DESKTOP_MCP_COMMAND' ) : false;
		return is_string( $command ) && '' !== $command ? $command : null;
	}

	/**
	 * Where AI tools connect, or null when the site has no connection. Only
	 * known once the REST API has started, which is when the adapter sets it up.
	 */
	public static function address(): ?string {
		return null === self::$connection
			? null
			: rest_url( self::$connection['server_route_namespace'] . '/' . self::$connection['server_route'] );
	}

	/**
	 * What WordPress and other plugins offer through the same connection.
	 *
	 * @return array<int,array{name:string,label:string,changes:bool}>
	 */
	public static function others(): array {
		if ( null === self::$connection ) {
			return array();
		}

		$offered   = array_merge( self::$connection['tools'], self::$connection['resources'], self::$connection['prompts'] );
		$runs_any  = in_array( 'mcp-adapter/execute-ability', $offered, true );
		$abilities = array();
		foreach ( wp_get_abilities() as $ability ) {
			$name = $ability->get_name();
			if ( in_array( $name, array( ...self::READ, ...self::CHANGE, ...self::GENERIC ), true ) ) {
				continue;
			}
			if ( in_array( $name, $offered, true ) || ( $runs_any && McpAbilityExposure::is_public( $ability ) ) ) {
				$abilities[] = array(
					'name'    => $name,
					'label'   => $ability->get_label(),
					'changes' => self::makes_changes( $ability ),
				);
			}
		}

		// The ones that can change something come first.
		usort(
			$abilities,
			static fn( array $a, array $b ): int => array( $b['changes'], $a['name'] ) <=> array( $a['changes'], $b['name'] )
		);
		return $abilities;
	}

	/**
	 * Whether an ability can change something. One that doesn't say counts as
	 * if it could.
	 *
	 * @param WP_Ability $ability Ability.
	 */
	private static function makes_changes( WP_Ability $ability ): bool {
		return true !== ( $ability->get_meta_item( 'annotations', array() )['readonly'] ?? null );
	}
}
