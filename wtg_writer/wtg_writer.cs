// Writes a WaterGEMS model (.wtg with its .wtg.sqlite) from a network of WaterLite, by the WaterGEMS that is installed on this PC.
// The file format is Bentley's own, so only WaterGEMS itself writes it: this program loads the OpenFlows.Water.dll of the installation
// and calls it by name. Nothing of Bentley is needed to build it and nothing of Bentley is handed on with it.
//
//   wtg_writer find                          is there a WaterGEMS? {"ok":true,"dir":...,"version":...}
//   wtg_writer write <job.json> <out.wtg>    writes, computes and reads back the results
//
// The last line of the output is one JSON object. ok:false has a code: not_found, licence, unsupported, failed.
// Build: scripts/build-wtg-writer.ps1 (csc of the .NET Framework 4, C# 5).
using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;
using Microsoft.Win32;

static class WtgWriter
{
    class Stop : Exception { public string Code; public Stop(string code, string text) : base(text) { Code = code; } }

    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue, RecursionLimit = 64 };
    static string dir;

    [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool SetDllDirectory(string path);

    [DllImport("kernel32")]
    static extern IntPtr GetStdHandle(int which);
    [DllImport("kernel32")]
    static extern bool SetHandleInformation(IntPtr handle, int mask, int flags);

    static int Main(string[] args)
    {
        // WaterGEMS starts its licence client, which stays open. It must not take the output along: who waits for its end would wait for the client
        foreach (int which in new[] { -10, -11, -12 }) SetHandleInformation(GetStdHandle(which), 1, 0);
        Console.OutputEncoding = new UTF8Encoding(false);
        Dictionary<string, object> said;
        try
        {
            if (args.Length == 1 && args[0] == "find") { dir = Find(); said = new Dictionary<string, object> { { "ok", true }, { "dir", dir }, { "version", Version() } }; }
            else if (args.Length == 3 && args[0] == "write")
            {
                string job = Path.GetFullPath(args[1]), outFile = Path.GetFullPath(args[2]);
                dir = Find();
                Prepare();
                // One at a time, each with a temporary folder of its own: WaterGEMS keeps its working copies and results there by the
                // name of the file, and two at once were seen to give back the heads of the other
                string temp = Path.Combine(Path.GetDirectoryName(outFile), "temp" + Process.GetCurrentProcess().Id);
                Directory.CreateDirectory(temp);
                Environment.SetEnvironmentVariable("TEMP", temp);
                Environment.SetEnvironmentVariable("TMP", temp);
                using (var turn = new System.Threading.Mutex(false, @"Local\WaterLite.wtg_writer"))
                {
                    bool mine = false;
                    try { mine = turn.WaitOne(TimeSpan.FromMinutes(3)); }
                    catch (System.Threading.AbandonedMutexException) { mine = true; } // the one before was stopped
                    if (!mine) throw new Stop("failed", "Another export to WaterGEMS is still running. Try again when it has ended");
                    said = Write(job, outFile, temp);
                    // What is still open goes with the work folder of the app
                    try { Directory.Delete(temp, true); } catch (IOException) { } catch (UnauthorizedAccessException) { }
                    turn.ReleaseMutex();
                }
            }
            else throw new Stop("failed", "usage: wtg_writer find | write <job.json> <out.wtg>");
        }
        catch (Exception e)
        {
            Exception x = Inner(e);
            Stop s = x as Stop;
            Console.Error.WriteLine(x);
            said = new Dictionary<string, object> { { "ok", false }, { "code", s != null ? s.Code : "failed" }, { "error", FirstLine(x.Message) } };
        }
        Console.WriteLine(Json.Serialize(said));
        Console.Out.Flush();
        // WaterGEMS leaves threads behind that keep a program from ending
        Environment.Exit(true.Equals(said["ok"]) ? 0 : 1);
        return 0;
    }

    static Exception Inner(Exception e)
    {
        while (e is TargetInvocationException && e.InnerException != null) e = e.InnerException;
        return e;
    }

    static string FirstLine(string s) { return (s ?? "").Split('\r', '\n')[0].Trim(); }

    // ------------------------------------------------------------------ the installation

    const string Dll = "OpenFlows.Water.dll";

    /// Only places that need an administrator to write to are looked at, as a program is loaded from there.
    static string Find()
    {
        var found = new List<string>();
        foreach (RegistryView view in new[] { RegistryView.Registry64, RegistryView.Registry32 })
            using (RegistryKey root = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, view))
            using (RegistryKey list = root.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"))
            {
                if (list == null) continue;
                foreach (string name in list.GetSubKeyNames())
                    using (RegistryKey k = list.OpenSubKey(name))
                    {
                        string title = k == null ? null : k.GetValue("DisplayName") as string, at = k == null ? null : k.GetValue("InstallLocation") as string;
                        if (title != null && !string.IsNullOrEmpty(at) && (title.Contains("OpenFlows") || title.Contains("WaterGEMS") || title.Contains("WaterCAD"))) found.Add(at);
                    }
            }
        string bentley = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Bentley");
        if (Directory.Exists(bentley)) found.AddRange(Directory.GetDirectories(bentley));
        string best = found.Select(d => d.Trim().Trim('"').TrimEnd('\\')).Distinct(StringComparer.OrdinalIgnoreCase)
            .Where(d => File.Exists(Path.Combine(d, Dll)) && File.Exists(Path.Combine(d, "WaterGEMS.exe")))
            .OrderByDescending(d => { Version v; return System.Version.TryParse(FileVersionInfo.GetVersionInfo(Path.Combine(d, Dll)).FileVersion ?? "", out v) ? v : new Version(0, 0); }).FirstOrDefault();
        if (best == null) throw new Stop("not_found", "WaterGEMS (with OpenFlows.Water.dll) is not installed on this PC");
        return best;
    }

    static string Version() { return FileVersionInfo.GetVersionInfo(Path.Combine(dir, Dll)).FileVersion; }

    static void Prepare()
    {
        AppDomain.CurrentDomain.AssemblyResolve += (s, a) =>
        {
            string file = Path.Combine(dir, new AssemblyName(a.Name).Name + ".dll");
            return File.Exists(file) ? Assembly.LoadFrom(file) : null;
        };
        SetDllDirectory(dir);
        Environment.SetEnvironmentVariable("PATH", dir + ";" + Environment.GetEnvironmentVariable("PATH"));
        Directory.SetCurrentDirectory(dir);
    }

    // ------------------------------------------------------------------ calling by name

    const BindingFlags Any = BindingFlags.Instance | BindingFlags.Public;
    static readonly Dictionary<string, PropertyInfo> props = new Dictionary<string, PropertyInfo>();
    static readonly Dictionary<string, MethodInfo[]> methods = new Dictionary<string, MethodInfo[]>();

    /// Properties of the class itself and of its interfaces: some are to be had by an interface only.
    static PropertyInfo Prop(object o, string name, bool write)
    {
        Type t = o.GetType();
        string key = t.FullName + "|" + name + write;
        PropertyInfo p;
        if (props.TryGetValue(key, out p)) return p;
        p = new[] { t }.Concat(t.GetInterfaces()).SelectMany(x => x.GetProperties(Any)).FirstOrDefault(x => x.Name == name && x.GetIndexParameters().Length == 0 && (write ? x.CanWrite : x.CanRead));
        if (p == null) throw new Stop("unsupported", "This version of WaterGEMS has no " + t.Name + "." + name);
        return props[key] = p;
    }

    static object Get(object o, string path)
    {
        foreach (string name in path.Split('.')) o = Prop(o, name, false).GetValue(o, null);
        return o;
    }

    static void Set(object o, string name, object value)
    {
        PropertyInfo p = Prop(o, name, true);
        if (p.PropertyType.IsEnum && value is string) value = Enum.Parse(p.PropertyType, (string)value);
        p.SetValue(o, value, null);
    }

    static object Call(object o, string name, params object[] args)
    {
        Type t = o.GetType();
        string key = t.FullName + "|" + name;
        MethodInfo[] all;
        if (!methods.TryGetValue(key, out all))
            methods[key] = all = new[] { t }.Concat(t.GetInterfaces()).SelectMany(x => x.GetMethods(Any)).Where(m => m.Name == name).ToArray();
        MethodInfo fit = all.FirstOrDefault(m =>
        {
            ParameterInfo[] ps = m.GetParameters();
            return ps.Length == args.Length && !ps.Where((p, i) => args[i] == null ? p.ParameterType.IsValueType : !p.ParameterType.IsInstanceOfType(args[i])).Any();
        });
        if (fit == null) throw new Stop("unsupported", "This version of WaterGEMS has no " + t.Name + "." + name + "(" + args.Length + ")");
        return fit.Invoke(o, args);
    }

    // ------------------------------------------------------------------ the job

    static double Num(Dictionary<string, object> o, string key) { return Convert.ToDouble(o[key], CultureInfo.InvariantCulture); }
    static string Str(Dictionary<string, object> o, string key) { object v; return o.TryGetValue(key, out v) && v != null ? Convert.ToString(v, CultureInfo.InvariantCulture) : ""; }
    static IEnumerable<Dictionary<string, object>> List(Dictionary<string, object> o, string key) { return ((IEnumerable)o[key]).Cast<Dictionary<string, object>>(); }

    static Type api;
    static object Static(string name, params object[] args)
    {
        MethodInfo m = api.GetMethods(BindingFlags.Static | BindingFlags.Public).FirstOrDefault(x => x.Name == name && x.GetParameters().Length == args.Length
            && !x.GetParameters().Where((p, i) => !p.ParameterType.IsInstanceOfType(args[i])).Any());
        if (m == null) throw new Stop("unsupported", "This version of WaterGEMS has no OpenFlowsWater." + name);
        return m.Invoke(null, args);
    }

    /// An empty model. The programming interface can open a model but not make one; the project manager behind an open model can. So a
    /// bare project with the prototype database of the installation is opened, closed again, and the new one made by WaterGEMS itself.
    static object Empty(string work)
    {
        string seed = Path.Combine(work, "seed.wtg"), prototype = Path.Combine(dir, "WaterPrototype.Sqlite.db");
        if (!File.Exists(prototype)) throw new Stop("unsupported", "This version of WaterGEMS has no WaterPrototype.Sqlite.db");
        File.Copy(prototype, seed + ".sqlite", true);
        File.SetAttributes(seed + ".sqlite", FileAttributes.Normal);
        File.WriteAllText(seed, "<?xml version=\"1.0\" encoding=\"utf-8\"?>\r\n<StorageFile xmlns=\"http://www.haestad.com\">\r\n  <StorageFileHeader Version=\"1\" Id=\"" + Guid.NewGuid()
            + "\" Label=\"Project Settings\" ProductCreated=\"6\" ProductLastModified=\"6\" ProductVersionCreated=\"" + Version() + "\" ProductVersionLastModified=\"" + Version()
            + "\" RegistrationNumberLastModified=\"\" TotalNumberOfOpens=\"0\" />\r\n</StorageFile>\r\n", new UTF8Encoding(false));
        object first = Static("Open", seed, false), projects = Get(first, "ProjectManager");
        Call(first, "Close");
        Call(projects, "CreateProject", Path.Combine(work, "model.wtg"));
        return Get(projects, "CurrentProject");
    }

    /// The label of a scenario can be set by one of its interfaces only.
    static void Label(object o, string text) { Set(o, "Label", text); }

    static void Demands(object input, IEnumerable<KeyValuePair<double, object>> list)
    {
        object all = Get(input, "DemandCollection"), now = Call(all, "Get");
        Call(now, "Clear");
        foreach (var d in list) Call(now, "Add", d.Key, d.Value);
        Call(all, "Set", now);
    }

    /// A factor for each hour of the day. WaterGEMS wants the first one apart and at the end again.
    static object Pattern(object model, string label, double[] f)
    {
        object p = Call(Get(model, "Components.Patterns"), "Create", label), curve = Get(p, "PatternCurve"), points = Call(curve, "Get");
        Set(p, "PatternFormat", "Stepwise");
        Set(p, "PatternStartingMultiplier", f[0]);
        Call(points, "Clear");
        for (int h = 1; h <= f.Length; h++) Call(points, "Add", (double)h, f[h % f.Length]);
        Call(curve, "Set", points);
        return p;
    }

    static double[] Numbers(object list) { return ((IEnumerable)list).Cast<object>().Select(v => Convert.ToDouble(v, CultureInfo.InvariantCulture)).ToArray(); }

    static Dictionary<string, object> Write(string jobFile, string outFile, string work)
    {
        var job = Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(jobFile, Encoding.UTF8));
        Assembly water = Assembly.LoadFrom(Path.Combine(dir, Dll)), support = Assembly.LoadFrom(Path.Combine(dir, "Haestad.Support.dll"));
        Assembly units = Assembly.LoadFrom(Path.Combine(dir, "OpenFlows.dll"));
        api = water.GetType("OpenFlows.Water.OpenFlowsWater", true);
        Type licence = water.GetType("OpenFlows.Water.WaterProductLicenseType", true), point = support.GetType("Haestad.Support.Support.GeometryPoint", true), si = units.GetType("OpenFlows.Units.UnitSystemType", true);
        Type points = typeof(List<>).MakeGenericType(point);
        Func<object, object, object> at = (x, y) => Activator.CreateInstance(point, Convert.ToDouble(x, CultureInfo.InvariantCulture), Convert.ToDouble(y, CultureInfo.InvariantCulture));

        object state;
        try { state = Static("StartSession", Enum.Parse(licence, "WaterGEMS")); }
        catch (Exception e) { if (Inner(e) is Stop) throw; throw new Stop("licence", "The WaterGEMS session did not start: " + FirstLine(Inner(e).Message)); }
        if (!true.Equals(Static("IsValid"))) throw new Stop("licence", "WaterGEMS gave no licence (" + state + ")");

        object model = Empty(work), net = Get(model, "Network");
        Call(Get(model, "Units"), "Reset", Enum.Parse(si, "SI"));
        var made = new Dictionary<string, object>();
        var junctions = new List<KeyValuePair<string, object>>();
        foreach (var n in List(job, "nodes"))
        {
            string type = Str(n, "type"), id = Str(n, "id");
            object e = Call(Get(net, type == "tank" ? "Tanks" : type == "reservoir" ? "Reservoirs" : "Junctions"), "Create", Str(n, "label")), i = Get(e, "Input");
            Call(i, "SetPoint", at(n["x"], n["y"]));
            Set(i, "IsActive", true);
            if (type == "tank")
            {
                Set(i, "BaseElevation", Num(n, "elev"));
                Set(i, "MinimumElevation", Num(n, "elev") + Num(n, "least"));
                Set(i, "InitialElevation", Num(n, "elev") + Num(n, "first"));
                Set(i, "MaximumElevation", Num(n, "elev") + Num(n, "full"));
                Set(i, "Diameter", Num(n, "dia"));
            }
            else if (type == "reservoir") Set(i, "Elevation", Num(n, "elev"));
            else
            {
                Set(i, "Elevation", Num(n, "elev"));
                if (Num(n, "demand") != 0)
                {
                    object all = Get(i, "DemandCollection"), list = Call(all, "Get");
                    Call(list, "Clear");
                    Call(list, "Add", Num(n, "demand"), null);
                    Call(all, "Set", list);
                }
                junctions.Add(new KeyValuePair<string, object>(id, e));
            }
            if (Str(n, "note") != "") Set(e, "Notes", Str(n, "note"));
            made[id] = e;
        }
        // Pumps and valves are nodes in WaterGEMS, links in WaterLite: the job has two short pipes to each
        var devices = new List<KeyValuePair<string, object>>();
        foreach (var d in List(job, "devices"))
        {
            string type = Str(d, "type"), id = Str(d, "id");
            object e = Call(Get(net, type == "pump" ? "Pumps" : type == "FCV" ? "FCVs" : "PRVs"), "Create", Str(d, "label")), i = Get(e, "Input");
            Call(i, "SetPoint", at(d["x"], d["y"]));
            Set(i, "IsActive", true);
            Set(i, "Elevation", Num(d, "elev"));
            if (type == "pump")
            {
                object pump = Call(Get(model, "Components.PumpDefinitions"), "Create", Str(d, "label")), head = Get(pump, "Head"), eff = Get(pump, "Efficiency");
                Set(head, "PumpDefinitionType", "Standard");
                Set(head, "ShutoffHead", Num(d, "h0"));
                Set(head, "DesignFlow", Num(d, "q1"));
                Set(head, "DesignHead", Num(d, "h1"));
                Set(head, "MaxOperatingFlow", Num(d, "q2"));
                Set(head, "MaxOperatingHead", Num(d, "h2"));
                Set(eff, "PumpEfficiencyType", "ConstantEfficiencyType");
                Set(eff, "ConstantEfficiency", Num(d, "efficiency"));
                Set(i, "PumpDefinition", pump);
                Set(i, "InitialStatus", true.Equals(d["closed"]) ? 1 : 0); // 0: on
                Set(i, "InitialRelativeSpeedFactor", Num(d, "speed"));
            }
            else
            {
                Set(i, "ValveDiameter", Num(d, "dia"));
                Set(i, "SpecifyLocalMinorLoss", true);
                Set(i, "LocalMinorLossCoefficient", Num(d, "k"));
                if (type == "FCV") Set(i, "InitialFlowSetting", Num(d, "setting"));
                else
                {
                    Set(i, "PressureValveSetting", "ValveHGL");
                    Set(i, "InitialSetting", Num(d, "setting"));
                }
                Set(i, "InitialStatus", true.Equals(d["closed"]) ? "Closed" : type == "open" ? "Inactive" : "Active");
            }
            if (Str(d, "note") != "") Set(e, "Notes", Str(d, "note"));
            made[Str(d, "key")] = e;
            devices.Add(new KeyValuePair<string, object>(id, e));
        }
        var pipes = new List<KeyValuePair<string, object>>();
        object pipeList = Get(net, "Pipes");
        var oneWay = new List<int>();
        foreach (var p in List(job, "pipes"))
        {
            object e = Call(pipeList, "Create", Str(p, "label")), i = Get(e, "Input");
            IList line = (IList)Activator.CreateInstance(points);
            foreach (object q in (IEnumerable)p["points"]) { object[] xy = ((IEnumerable)q).Cast<object>().ToArray(); line.Add(at(xy[0], xy[1])); }
            Call(i, "SetPoints", line);
            Set(i, "StartNode", made[Str(p, "from")]);
            Set(i, "StopNode", made[Str(p, "to")]);
            Set(i, "IsUserDefinedLength", true);
            Set(i, "Length", Num(p, "length"));
            Set(i, "IsActive", true);
            Set(i, "Diameter", Num(p, "inner"));
            Set(i, "Material", Str(p, "material"));
            Set(i, "FrictionCoefficient", Num(p, "c"));
            if (Num(p, "k") > 0) { Set(i, "SpecifyLocalMinorLoss", true); Set(i, "LocalMinorLossCoefficient", Num(p, "k")); }
            if (true.Equals(p["closed"])) Set(i, "InitialStatus", "Closed");
            if (Str(p, "note") != "") Set(e, "Notes", Str(p, "note"));
            if (Str(p, "leaves") != "") Set(Get(made[Str(p, "leaves")], "Input"), "DownstreamLink", e); // of a pump or valve
            else if (Str(p, "enters") == "") pipes.Add(new KeyValuePair<string, object>(Str(p, "id"), e));
            if (true.Equals(p["oneWay"])) oneWay.Add((int)Get(e, "Id"));
        }
        object data = Get(model, "DomainDataSet"), scenarios = Get(model, "ScenarioManager"), basis = Get(model, "ActiveScenario");
        object basisCore = Call(scenarios, "Element", Get(basis, "Id"));
        if (oneWay.Count > 0)
        {
            int kind = (int)Get(Get(net, "Pipes"), "ElementTypeID"), physical = (int)Call(basisCore, "AlternativeID", "Physical");
            object field = Call(Call(data, "AlternativeManager", "Physical"), "AlternativeField", "Physical_HasCheckValve", kind, physical);
            foreach (int id in oneWay) Call(field, "SetValue", id, true);
        }
        Label(basis, Str(job, "scenario"));

        // The engine of 2026 lets water into a full tank for ever, that of EPANET 2.00.12 shuts it as WaterLite does
        object engine = Call(Call(scenarios, "CalculationOptionsManager", "EpaNetEngine"), "CalculationOptionsField", "EngineCompatibility");
        Call(engine, "SetValue", Convert.ToInt32(Call(basisCore, "CalculationOptionsID", "EpaNetEngine")), 2);

        // The day: a scenario of its own under the first, with its own levels, demands and calculation options
        var day = job.ContainsKey("day") ? (Dictionary<string, object>)job["day"] : null;
        object daily = null;
        if (day != null)
        {
            daily = Call(Get(model, "Scenarios"), "Create", (int)Get(basis, "Id"));
            Label(daily, "24 Hours");
            object core = Call(scenarios, "Element", Get(daily, "Id"));
            foreach (string name in new[] { "InitialSettings", "Demand" })
            {
                object own = Call(Call(data, "AlternativeManager", name), "Add", (int)Call(core, "AlternativeID", name));
                Label(Call(Call(data, "AlternativeManager", name), "Element", own), "24 Hours");
                Call(core, "AlternativeID", name, own);
            }
            object kinds = Call(scenarios, "CalculationOptionsManager", "EpaNetEngine"), set = Call(kinds, "Copy", Call(core, "CalculationOptionsID", "EpaNetEngine"));
            Label(Call(kinds, "Element", set), "24 Hours");
            Call(core, "CalculationOptionsID", "EpaNetEngine", set);
            Call(daily, "MakeCurrent");
            object o = Get(daily, "Options");
            Set(o, "TimeAnalysisType", "EpsType");
            Set(o, "Duration", 24.0);
            Set(o, "HydraulicTimeStep", Num(day, "step"));
            foreach (var t in List(day, "tanks")) Set(Get(made[Str(t, "id")], "Input"), "InitialElevation", Num(t, "level"));
            var patterns = new Dictionary<string, object> { { "", null } };
            foreach (var p in List(day, "patterns")) patterns[Str(p, "name")] = Pattern(model, Str(p, "name"), Numbers(p["factors"]));
            foreach (var d in List(day, "demands"))
                Demands(Get(made[Str(d, "id")], "Input"), List(d, "list").Select(x => new KeyValuePair<double, object>(Num(x, "lps"), patterns[Str(x, "pattern")])));
            // The filling of the tanks: opened and shut by the clock
            foreach (var c in List(day, "changes"))
            {
                object valve = made[Str(c, "id")];
                string name = Str(c, "name");
                bool open = true.Equals(c["open"]);
                object act = Call(Get(model, "Components.ControlActions"), "Create", name), when = Call(Get(model, "Components.ControlConditions"), "Create", name), control = Call(Get(model, "Components.Controls"), "Create", name);
                Set(act, "Element", valve);
                object how = Get(act, "FCV"), clock;
                Set(how, "FCVAttribute", open ? "FCVSetting" : "FCVStatus");
                if (open) Set(how, "Discharge", Num(c, "lps")); else Set(how, "FCVStatus", "Closed");
                Set(when, "SimpleConditionType", "ClockTime");
                clock = Get(when, "ClockTimeCondition");
                Set(clock, "Comparison", "Equals");
                Set(clock, "ClockTime", new DateTime(2000, 1, 1, (int)Num(c, "hour"), 0, 0));
                Set(control, "ControlType", "SimpleType");
                Set(control, "Condition", when);
                Set(control, "Action", act);
            }
            // A VFD pump: WaterLite has worked out its speed for each hour, the clock sets it
            foreach (var s in List(day, "speeds"))
            {
                object pump = made[Str(s, "id")];
                double[] list = Numbers(s["list"]);
                Set(Get(pump, "Input"), "InitialRelativeSpeedFactor", list[0]);
                for (int h = 1; h < list.Length; h++)
                {
                    if (Math.Abs(list[h] - list[h - 1]) < 1e-6) continue;
                    string name = Str(s, "label") + " speed " + h.ToString("00") + ":00";
                    object act = Call(Get(model, "Components.ControlActions"), "Create", name), when = Call(Get(model, "Components.ControlConditions"), "Create", name), control = Call(Get(model, "Components.Controls"), "Create", name);
                    Set(act, "Element", pump);
                    object how = Get(act, "Pump");
                    Set(how, "PumpAttribute", "PumpSetting");
                    Set(how, "RelativeSpeedFactor", list[h]);
                    Set(when, "SimpleConditionType", "ClockTime");
                    object clock = Get(when, "ClockTimeCondition");
                    Set(clock, "Comparison", "Equals");
                    Set(clock, "ClockTime", new DateTime(2000, 1, 1, h, 0, 0));
                    Set(control, "ControlType", "SimpleType");
                    Set(control, "Condition", when);
                    Set(control, "Action", act);
                }
            }
            foreach (object id in (IEnumerable)day["openAtStart"]) Set(Get(made[Convert.ToString(id)], "Input"), "InitialStatus", "Active");
        }
        // The junctions keep their mean demand; the hour of the peak is a factor of the calculation options
        if (Num(job, "peakFactor") != 1)
        {
            object options = Get(basis, "Options");
            Set(options, "DemandAdjustments", "Active");
            object adjust = Get(options, "ActiveDemandAdjustments"), changes = Call(adjust, "Get");
            Call(changes, "Clear");
            object one = Call(changes, "Add");
            Set(one, "Operation", "Multiply");
            Set(one, "Value", Num(job, "peakFactor"));
            Call(adjust, "Set", changes);
        }

        var said = new Dictionary<string, object> { { "ok", true }, { "version", Version() }, { "nodes", made.Count }, { "pipes", pipes.Count }, { "computed", false } };
        if (daily != null)
        {
            try
            {
                Compute(daily);
                // The hours among the steps: there is one more wherever a control or a full tank changes something
                double[] times = Numbers(Get(daily, "TimeStepsInSeconds"));
                int[] hours = Enumerable.Range(0, 25).Select(h => Array.FindIndex(times, t => Math.Abs(t - h * 3600) < 1)).ToArray();
                Func<object, object> each = values => { object[] all = ((IEnumerable)values).Cast<object>().ToArray(); return hours.Select(k => k < 0 || k >= all.Length || all[k] == null ? null : Round(all[k])).ToArray(); };
                var heads = new Dictionary<string, object>();
                foreach (var j in junctions) heads[j.Key] = each(Call(Get(j.Value, "Results"), "HydraulicGrades"));
                foreach (var t in List(day, "tanks")) heads[Str(t, "id")] = each(Call(Get(made[Str(t, "id")], "Results"), "HydraulicGrades"));
                said["dayHead"] = heads;
            }
            catch (Exception e) { said["dayNote"] = Inner(e).GetType().Name + ": " + FirstLine(Inner(e).Message); }
        }
        try
        {
            string note = Compute(basis);
            // Read by the head and the level, both in m: the pressure has a unit of its own
            var head = new Dictionary<string, object>();
            foreach (var j in junctions) head[j.Key] = Round(Call(Get(j.Value, "Results"), "HydraulicGrade"));
            var flow = new Dictionary<string, object>();
            foreach (var p in pipes.Concat(devices)) flow[p.Key] = Round(Call(Get(p.Value, "Results"), "Flow"));
            said["head"] = head; said["flow"] = flow; said["computed"] = true; said["note"] = note;
        }
        catch (Exception e) { said["note"] = Inner(e).GetType().Name + ": " + FirstLine(Inner(e).Message); }
        // Saving writes the database only. The .wtg itself holds the settings of the screen; WaterGEMS writes its units there and adds the rest
        string model0 = Path.Combine(work, "model.wtg");
        Call(Get(model, "NumericPresentationManager"), "SaveAs", model0, Get(model, "ProjectManager.StorageWriteContext"));
        Call(model, "Save");
        Call(model, "Close");
        foreach (string end in new[] { "", ".sqlite" })
        {
            if (!File.Exists(model0 + end)) throw new Stop("failed", "WaterGEMS did not save the model");
            File.Copy(model0 + end, outFile + end, true);
        }
        return said;
    }

    /// Computes a scenario, which stays the one shown.
    static string Compute(object scenario)
    {
        Call(scenario, "MakeCurrent");
        try { Call(scenario, "Run"); return ""; }
        catch (Exception e)
        {
            if (!Inner(e).GetType().Name.Contains("EngineWarnings")) throw; // warnings: computed all the same
            return "warnings";
        }
    }

    static object Round(object v)
    {
        double d = Convert.ToDouble(v, CultureInfo.InvariantCulture);
        return double.IsNaN(d) || double.IsInfinity(d) || Math.Abs(d) > 1e6 ? null : (object)Math.Round(d, 5); // a node without a result has a huge number
    }
}
