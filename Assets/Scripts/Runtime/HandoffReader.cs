using System;
using System.Collections.Generic;
using System.IO;
using UnityEngine;

namespace Q18.Runtime
{
    /// <summary>
    /// Reads handoff.json by field name. Ignores unknown fields, never iterates all segments.
    /// Required fields cause hard failure if missing.
    /// </summary>
    public static class HandoffReader
    {
        private static Dictionary<string, object> _root;
        private static readonly HashSet<string> _consumed = new HashSet<string>();
        private static readonly HashSet<string> _allKeys = new HashSet<string>();

        private static string _loadedPath;

        public static void Load(string path)
        {
            if (!File.Exists(path))
                throw new InvalidOperationException($"handoff.json not found at: {path}");
            // Only clear keys on first load or different file — consumed accumulates across the process
            if (_loadedPath != path)
            {
                string json = File.ReadAllText(path);
                _root = MiniJson.Deserialize(json) as Dictionary<string, object>;
                if (_root == null)
                    throw new InvalidOperationException("handoff.json failed to parse");
                _allKeys.Clear();
                CollectKeys(_root, "", _allKeys);
                _loadedPath = path;
                // _consumed is NOT cleared — it accumulates across the entire process lifetime
            }
        }

        /// <summary>Force-clear consumed set. Call only once at process start.</summary>
        public static void ResetConsumed()
        {
            _consumed.Clear();
        }

        public static void LoadFromResources()
        {
            // Assets/Handoff/handoff.json → needs to be .txt for TextAsset
            // Alternative: use StreamingAssets or direct file path
            string path = Path.Combine(Application.dataPath, "Handoff", "handoff.json");
            Load(path);
        }

        /// <summary>Get a required top-level section as Dictionary.</summary>
        public static Dictionary<string, object> RequireSection(string name)
        {
            _consumed.Add(name);
            if (!_root.ContainsKey(name))
                throw new InvalidOperationException($"required_missing: handoff.json has no section '{name}'");
            var section = _root[name] as Dictionary<string, object>;
            if (section == null)
                throw new InvalidOperationException($"required_missing: handoff.json['{name}'] is not an object");
            return section;
        }

        /// <summary>Get a required field from a section.</summary>
        public static T RequireField<T>(Dictionary<string, object> section, string sectionName, string fieldName)
        {
            string key = sectionName + "." + fieldName;
            _consumed.Add(key);
            if (!section.ContainsKey(fieldName))
                throw new InvalidOperationException($"required_missing: {key}");
            object val = section[fieldName];
            if (val is T typed)
                return typed;
            // Handle numeric conversions (MiniJson returns double for all numbers)
            if (typeof(T) == typeof(int) && val is double d)
                return (T)(object)(int)d;
            if (typeof(T) == typeof(float) && val is double d2)
                return (T)(object)(float)d2;
            throw new InvalidOperationException($"required_missing: {key} has wrong type (expected {typeof(T).Name}, got {val?.GetType().Name})");
        }

        /// <summary>Get a required array from a section.</summary>
        public static List<object> RequireArray(string name)
        {
            _consumed.Add(name);
            if (!_root.ContainsKey(name))
                throw new InvalidOperationException($"required_missing: handoff.json has no array '{name}'");
            var arr = _root[name] as List<object>;
            if (arr == null)
                throw new InvalidOperationException($"required_missing: handoff.json['{name}'] is not an array");
            return arr;
        }

        /// <summary>Get an optional field, returns default if missing.</summary>
        public static T OptionalField<T>(Dictionary<string, object> section, string sectionName, string fieldName, T defaultValue)
        {
            string key = sectionName + "." + fieldName;
            _consumed.Add(key);
            if (!section.ContainsKey(fieldName))
                return defaultValue;
            object val = section[fieldName];
            if (val is T typed)
                return typed;
            if (typeof(T) == typeof(int) && val is double d)
                return (T)(object)(int)d;
            if (typeof(T) == typeof(float) && val is double d2)
                return (T)(object)(float)d2;
            return defaultValue;
        }

        /// <summary>Mark a field as consumed (for reporting).</summary>
        public static void MarkConsumed(string path)
        {
            _consumed.Add(path);
        }

        /// <summary>
        /// Produce the three-class report: consumed, no_consumer (known_unused), unknown (not in schema).
        /// Must be called AFTER all reading is done.
        /// </summary>
        public static FieldReport GenerateReport(HashSet<string> schemaFields = null)
        {
            var report = new FieldReport();
            foreach (var key in _allKeys)
            {
                if (_consumed.Contains(key))
                    report.Consumed.Add(key);
                else
                    report.NoConsumer.Add(key);
            }
            // Schema-only fields (in schema but not in handoff) would be required_missing
            if (schemaFields != null)
            {
                foreach (var sf in schemaFields)
                {
                    if (!_allKeys.Contains(sf))
                        report.RequiredMissing.Add(sf);
                }
            }
            return report;
        }

        private static void CollectKeys(Dictionary<string, object> dict, string prefix, HashSet<string> keys)
        {
            foreach (var kv in dict)
            {
                string path = string.IsNullOrEmpty(prefix) ? kv.Key : prefix + "." + kv.Key;
                keys.Add(path);
                if (kv.Value is Dictionary<string, object> sub)
                    CollectKeys(sub, path, keys);
                // Don't recurse into arrays — they're indexed by position, not name
            }
        }
    }

    public class FieldReport
    {
        public List<string> Consumed = new List<string>();
        public List<string> NoConsumer = new List<string>();
        public List<string> RequiredMissing = new List<string>();

        public void Print()
        {
            Debug.Log($"=== Handoff Field Report ===");
            Debug.Log($"Consumed ({Consumed.Count}):");
            foreach (var f in Consumed) Debug.Log($"  [consumed] {f}");
            Debug.Log($"No Consumer ({NoConsumer.Count}):");
            foreach (var f in NoConsumer) Debug.Log($"  [no_consumer] {f}");
            if (RequiredMissing.Count > 0)
            {
                Debug.LogError($"Required Missing ({RequiredMissing.Count}):");
                foreach (var f in RequiredMissing) Debug.LogError($"  [required_missing] {f}");
            }
        }

        public bool HasMissing => RequiredMissing.Count > 0;
    }

    /// <summary>Minimal JSON parser (no external dependency).</summary>
    public static class MiniJson
    {
        public static object Deserialize(string json)
        {
            if (string.IsNullOrEmpty(json)) return null;
            return JsonUtility_Parse(json);
        }

        // Use Unity's built-in JsonUtility? No — it requires [Serializable] classes.
        // Use a simple recursive descent parser instead.
        private static int _pos;
        private static string _json;

        private static object JsonUtility_Parse(string json)
        {
            _json = json;
            _pos = 0;
            return ParseValue();
        }

        private static void SkipWhitespace()
        {
            while (_pos < _json.Length && char.IsWhiteSpace(_json[_pos])) _pos++;
        }

        private static object ParseValue()
        {
            SkipWhitespace();
            if (_pos >= _json.Length) return null;
            char c = _json[_pos];
            if (c == '{') return ParseObject();
            if (c == '[') return ParseArray();
            if (c == '"') return ParseString();
            if (c == 't' || c == 'f') return ParseBool();
            if (c == 'n') return ParseNull();
            return ParseNumber();
        }

        private static Dictionary<string, object> ParseObject()
        {
            var dict = new Dictionary<string, object>();
            _pos++; // skip {
            SkipWhitespace();
            if (_pos < _json.Length && _json[_pos] == '}') { _pos++; return dict; }
            while (true)
            {
                SkipWhitespace();
                string key = ParseString();
                SkipWhitespace();
                _pos++; // skip :
                object val = ParseValue();
                dict[key] = val;
                SkipWhitespace();
                if (_pos >= _json.Length || _json[_pos] == '}') { _pos++; break; }
                _pos++; // skip ,
            }
            return dict;
        }

        private static List<object> ParseArray()
        {
            var list = new List<object>();
            _pos++; // skip [
            SkipWhitespace();
            if (_pos < _json.Length && _json[_pos] == ']') { _pos++; return list; }
            while (true)
            {
                list.Add(ParseValue());
                SkipWhitespace();
                if (_pos >= _json.Length || _json[_pos] == ']') { _pos++; break; }
                _pos++; // skip ,
            }
            return list;
        }

        private static string ParseString()
        {
            _pos++; // skip opening "
            int start = _pos;
            var sb = new System.Text.StringBuilder();
            while (_pos < _json.Length)
            {
                char c = _json[_pos];
                if (c == '\\')
                {
                    _pos++;
                    if (_pos < _json.Length)
                    {
                        char esc = _json[_pos];
                        switch (esc)
                        {
                            case '"': sb.Append('"'); break;
                            case '\\': sb.Append('\\'); break;
                            case '/': sb.Append('/'); break;
                            case 'n': sb.Append('\n'); break;
                            case 'r': sb.Append('\r'); break;
                            case 't': sb.Append('\t'); break;
                            case 'u':
                                string hex = _json.Substring(_pos + 1, 4);
                                sb.Append((char)Convert.ToInt32(hex, 16));
                                _pos += 4;
                                break;
                            default: sb.Append(esc); break;
                        }
                    }
                }
                else if (c == '"')
                {
                    _pos++; // skip closing "
                    return sb.ToString();
                }
                else
                {
                    sb.Append(c);
                }
                _pos++;
            }
            return sb.ToString();
        }

        private static double ParseNumber()
        {
            int start = _pos;
            while (_pos < _json.Length && "0123456789+-.eE".IndexOf(_json[_pos]) >= 0) _pos++;
            return double.Parse(_json.Substring(start, _pos - start), System.Globalization.CultureInfo.InvariantCulture);
        }

        private static bool ParseBool()
        {
            if (_json.Substring(_pos, 4) == "true") { _pos += 4; return true; }
            _pos += 5; return false;
        }

        private static object ParseNull()
        {
            _pos += 4; return null;
        }
    }
}
