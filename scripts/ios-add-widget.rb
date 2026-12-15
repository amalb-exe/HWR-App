# Adds the home screen widget + Live Activity extension (ios/App/HWRWidget) to the Xcode project.
# Runs in CI before the unsigned archive, so the checked-in project stays untouched.
# Locally: `gem install xcodeproj && ruby scripts/ios-add-widget.rb` (then don't commit the project).
require 'xcodeproj'

project = Xcodeproj::Project.open(File.expand_path('../ios/App/App.xcodeproj', __dir__))
if project.targets.any? { |t| t.name == 'HWRWidget' }
  puts 'HWRWidget already present'
  exit 0
end
app = project.targets.find { |t| t.name == 'App' } or abort('App target missing')
app_settings = app.build_configurations.first.build_settings

widget = project.new_target(:app_extension, 'HWRWidget', :ios, '16.1', nil, :swift)
group = project.main_group.new_group('HWRWidget', 'HWRWidget')
widget.add_file_references([group.new_reference('HWRWidget.swift')])
group.new_reference('Info.plist')
group.new_reference('HWRWidget.entitlements')

widget.build_configurations.each do |c|
  s = c.build_settings
  s['PRODUCT_BUNDLE_IDENTIFIER'] = 'app.unimanager.hwr.widget'
  s['PRODUCT_NAME'] = '$(TARGET_NAME)'
  s['INFOPLIST_FILE'] = 'HWRWidget/Info.plist'
  s['GENERATE_INFOPLIST_FILE'] = 'NO'
  s['CODE_SIGN_ENTITLEMENTS'] = 'HWRWidget/HWRWidget.entitlements'
  s['SWIFT_VERSION'] = '5.0'
  s['TARGETED_DEVICE_FAMILY'] = '1,2'
  s['IPHONEOS_DEPLOYMENT_TARGET'] = '16.1'
  s['MARKETING_VERSION'] = app_settings['MARKETING_VERSION']
  s['CURRENT_PROJECT_VERSION'] = app_settings['CURRENT_PROJECT_VERSION']
  s['SKIP_INSTALL'] = 'YES'
  s['LD_RUNPATH_SEARCH_PATHS'] = ['$(inherited)', '@executable_path/Frameworks', '@executable_path/../../Frameworks']
end

app.add_dependency(widget)
embed = app.new_copy_files_build_phase('Embed Foundation Extensions')
embed.symbol_dst_subfolder_spec = :plug_ins
embed.add_file_reference(widget.product_reference).settings = { 'ATTRIBUTES' => ['RemoveHeadersOnCopy'] }
app.build_configurations.each { |c| c.build_settings['CODE_SIGN_ENTITLEMENTS'] = 'App/App.entitlements' }

project.save
puts 'HWRWidget target added'
