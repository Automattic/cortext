<?php
/**
 * What AI tools can do with Cortext over MCP.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Abilities;

defined( 'ABSPATH' ) || exit;

use Cortext\Rest\AiActivityController;
use Cortext\Runtime\Features;
use WP\MCP\Abilities\McpAbilityExposure;
use WP_Ability;
use WP_Error;

/**
 * Adds Cortext's abilities to the connection that WordPress's MCP Adapter
 * plugin sets up for the whole site. Does nothing without that plugin, or with
 * a version before 0.6.0, which doesn't have the rules this relies on.
 *
 * Only the abilities that read are offered. The ones that make changes stay
 * registered, since the app uses them, but no connection can call them.
 *
 * Nothing is offered until someone turns it on in Settings.
 */
final class AiTools {

	private const READ = array(
		'cortext/documents-query',
		'cortext/document-get',
		'cortext/collections-query',
		'cortext/collection-documents-query',
	);

	/** The adapter's own tools, which find and run any public ability. */
	private const GENERIC = array(
		'mcp-adapter/discover-abilities',
		'mcp-adapter/get-ability-info',
		'mcp-adapter/execute-ability',
	);

	private const OPTION = 'cortext_ai_tools_enabled';

	/**
	 * Whether an app is waiting for an answer over MCP, from any connection.
	 *
	 * @var bool
	 */
	private static bool $is_answering = false;

	/**
	 * Whether that answer has anything from Cortext.
	 *
	 * @var bool
	 */
	private static bool $has_read = false;

	/**
	 * What the site's connection offers, or null when there's no connection.
	 *
	 * @var array<string,mixed>|null
	 */
	private static ?array $connection = null;

	public function register(): void {
		// First, to know the adapter's own settings, and last, to know the final ones.
		add_filter( 'mcp_adapter_default_server_config', array( $this, 'remember_connection' ), PHP_INT_MIN );
		add_filter( 'mcp_adapter_default_server_config', array( $this, 'add_tools' ) );
		add_filter( 'mcp_adapter_default_server_config', array( $this, 'remember_connection' ), PHP_INT_MAX );

		// Any plugin can set up a connection of its own and add Cortext's
		// abilities to it, so the rules apply wherever the call comes from.
		foreach ( array( 'mcp_adapter_pre_tool_call', 'mcp_adapter_pre_resource_read', 'mcp_adapter_pre_prompt_get' ) as $hook ) {
			add_filter( $hook, array( $this, 'start_answer' ), PHP_INT_MIN );
		}
		add_filter( 'wp_pre_execute_ability', array( $this, 'check_ability' ), PHP_INT_MAX, 2 );
		foreach ( array( 'mcp_adapter_tool_call_result', 'mcp_adapter_resource_read_result', 'mcp_adapter_prompt_get_result' ) as $hook ) {
			add_filter( $hook, array( $this, 'finish_answer' ), PHP_INT_MAX );
		}
	}

	/**
	 * Whether someone turned it on. The desktop app keeps it next to the site,
	 * where the program that talks to the apps checks it without WordPress.
	 */
	public static function is_on(): bool {
		if ( ( new Features() )->is_desktop() ) {
			return (bool) AiActivityController::ledger()?->is_on();
		}
		return '1' === get_option( self::OPTION );
	}

	public static function turn( bool $on ): void {
		if ( ( new Features() )->is_desktop() ) {
			AiActivityController::ledger()?->turn( $on );
			return;
		}
		update_option( self::OPTION, $on ? '1' : '0', false );
	}

	/**
	 * Notes that an app is asking for something over MCP.
	 *
	 * @param mixed $input What the app sent.
	 * @return mixed
	 */
	public function start_answer( $input ) {
		self::$is_answering = true;
		self::$has_read     = false;
		return $input;
	}

	/**
	 * Stops Cortext's abilities inside an answer to an app, unless they read and
	 * it's turned on. The app itself and the REST API use them as always.
	 *
	 * @param mixed  $pre  What to return instead of running the ability.
	 * @param string $name Ability.
	 * @return mixed
	 */
	public function check_ability( $pre, string $name ) {
		if ( ! self::$is_answering || ! str_starts_with( $name, 'cortext/' ) ) {
			return $pre;
		}
		if ( ! in_array( $name, self::READ, true ) ) {
			return new WP_Error( 'cortext_ai_read_only', __( 'AI apps can read in Cortext, but not make changes.', 'cortext' ) );
		}
		if ( ! self::is_on() ) {
			return self::refusal();
		}
		self::$has_read = true;
		return $pre;
	}

	/**
	 * Holds back an answer with something from Cortext if it was turned off
	 * while the answer was being prepared.
	 *
	 * @param mixed $result Answer.
	 * @return mixed
	 */
	public function finish_answer( $result ) {
		$has_read           = self::$has_read;
		self::$is_answering = false;
		self::$has_read     = false;
		if ( ! $has_read ) {
			return $result;
		}
		// This request remembers the value from when it started.
		wp_cache_delete( self::OPTION, 'options' );
		return self::is_on() ? $result : self::refusal();
	}

	private static function refusal(): WP_Error {
		return new WP_Error( 'cortext_ai_off', __( 'AI access is turned off in Cortext. Do not try again until the person turns it back on.', 'cortext' ) );
	}

	/**
	 * Adds one tool per ability. On the web the connection belongs to the site,
	 * so what others offer stays. The desktop site only exists for Cortext, so
	 * nothing else is offered there.
	 *
	 * @param mixed $config Connection settings.
	 * @return mixed
	 */
	public function add_tools( $config ) {
		if ( ! is_array( $config ) ) {
			return $config;
		}

		if ( ( new Features() )->is_desktop() ) {
			$config['tools']     = self::READ;
			$config['resources'] = array();
			$config['prompts']   = array();
			return $config;
		}

		if ( ! self::is_on() || ! self::has_adapter() ) {
			return $config;
		}

		$config['tools'] = array_merge( $config['tools'] ?? self::$connection['tools'] ?? array(), self::READ );
		return $config;
	}

	/**
	 * Keeps the settings, to tell what else the connection offers. A filter can
	 * return only the ones it changes, and the adapter fills in the rest.
	 *
	 * @param mixed $config Connection settings.
	 * @return mixed
	 */
	public function remember_connection( $config ) {
		self::$connection = is_array( $config ) && self::has_adapter() ? $config + ( self::$connection ?? array() ) : null;
		return $config;
	}

	/** Whether the MCP Adapter is 0.6.0 or newer, the first with this class. */
	private static function has_adapter(): bool {
		return class_exists( McpAbilityExposure::class );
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
			// An app can't make changes with Cortext's, even if they're listed.
			if ( str_starts_with( $name, 'cortext/' ) || in_array( $name, self::GENERIC, true ) ) {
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
