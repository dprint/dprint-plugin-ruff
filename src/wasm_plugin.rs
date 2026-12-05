use super::configuration::{Configuration, resolve_config};

use dprint_core::configuration::{ConfigKeyMap, GlobalConfiguration};
use dprint_core::generate_plugin_code;
use dprint_core::plugins::CheckConfigUpdatesMessage;
use dprint_core::plugins::ConfigChange;
use dprint_core::plugins::FileEncoding;
use dprint_core::plugins::FileMatchingInfo;
use dprint_core::plugins::FormatError;
use dprint_core::plugins::FormatResult;
use dprint_core::plugins::PluginInfo;
use dprint_core::plugins::PluginResolveConfigurationResult;
use dprint_core::plugins::SyncFormatRequest;
use dprint_core::plugins::SyncHostFormatRequest;
use dprint_core::plugins::SyncPluginHandler;
use dprint_core::plugins::decode_file_bytes;

struct RuffPluginHandler;

impl SyncPluginHandler<Configuration> for RuffPluginHandler {
  fn resolve_config(
    &mut self,
    config: ConfigKeyMap,
    global_config: &GlobalConfiguration,
  ) -> PluginResolveConfigurationResult<Configuration> {
    let result = resolve_config(config, global_config);
    PluginResolveConfigurationResult {
      config: result.config,
      diagnostics: result.diagnostics,
      file_matching: FileMatchingInfo {
        file_extensions: vec![
          "py".to_string(),
          "pyi".to_string(),
          // disabled for a bit because I found it breaks notebooks in vscode
          // "ipynb".to_string()
        ],
        file_names: vec![],
        additive: false,
      },
    }
  }

  fn plugin_info(&mut self) -> PluginInfo {
    let version = env!("CARGO_PKG_VERSION").to_string();
    PluginInfo {
      name: env!("CARGO_PKG_NAME").to_string(),
      version: version.clone(),
      config_key: "ruff".to_string(),
      help_url: "https://dprint.dev/plugins/ruff".to_string(),
      config_schema_url: format!(
        "https://plugins.dprint.dev/dprint/dprint-plugin-ruff/{}/schema.json",
        version
      ),
      update_url: Some("https://plugins.dprint.dev/dprint/dprint-plugin-ruff/latest.json".to_string()),
      supports_range_formatting: true,
      skip_stable_format: false,
    }
  }

  fn license_text(&mut self) -> String {
    std::str::from_utf8(include_bytes!("../LICENSE")).unwrap().into()
  }

  fn check_config_updates(&self, _message: CheckConfigUpdatesMessage) -> Result<Vec<ConfigChange>, FormatError> {
    Ok(Vec::new())
  }

  fn format(
    &mut self,
    request: SyncFormatRequest<Configuration>,
    _format_with_host: impl FnMut(SyncHostFormatRequest) -> FormatResult,
  ) -> FormatResult {
    let (file_text, encoding) = decode_file_bytes(request.file_bytes)?;
    let range = request.range.map(|range| encoding.text_range(&file_text, range));
    // formatting the whole file removes a UTF-8 byte order mark, but formatting a range
    // only changes the range
    let removes_utf8_bom = range.is_none() && encoding == FileEncoding::Utf8Bom;
    let maybe_text = match range {
      Some(range) => super::format_text_range(request.file_path, &file_text, range, request.config),
      None => super::format_text(request.file_path, &file_text, request.config),
    }
    .map_err(FormatError::new)?;
    if removes_utf8_bom {
      // the file changes even when the text is already formatted, since the mark is removed
      return Ok(Some(FileEncoding::Utf8.encode(maybe_text.unwrap_or(file_text))));
    }
    Ok(maybe_text.map(|t| encoding.encode(t)))
  }
}

generate_plugin_code!(RuffPluginHandler, RuffPluginHandler);
