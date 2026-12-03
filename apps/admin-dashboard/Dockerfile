FROM php:8.3-apache

RUN a2enmod headers \
 && rm -rf /var/www/html/*

COPY apps/admin-dashboard/php/security.ini /usr/local/etc/php/conf.d/99-security.ini
COPY apps/admin-dashboard/apache/ports.conf /etc/apache2/ports.conf
COPY apps/admin-dashboard/apache/vhost.conf /etc/apache2/sites-available/000-default.conf

WORKDIR /var/www/html
COPY apps/admin-dashboard/src /var/www/html/src
COPY apps/admin-dashboard/templates /var/www/html/templates
COPY apps/admin-dashboard/public /var/www/html/public

RUN mkdir -p /var/run/apache2 \
 && chown -R www-data:www-data /var/www/html /var/run/apache2 \
 && chmod -R a-w /var/www/html

EXPOSE 8080
USER www-data
